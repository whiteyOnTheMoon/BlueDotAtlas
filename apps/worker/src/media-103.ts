import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import {
  probeVerdict,
  sniffFormat,
  SNIFF_BYTES,
  UPLOAD_FORMATS,
  type ProbeReport,
  type ProbeVerdict,
  type UploadFormat,
  type UploadProblem,
} from '@bluedotatlas/core/media-upload';
import {
  acceptMediaUpload,
  assetWithSha,
  claimQuarantinedUpload,
  quarantineKeyInUse,
  rejectMediaUpload,
  type MediaUploadDto,
  type openDatabase,
} from '@bluedotatlas/db';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';

/**
 * Roadmap 103 (DEC-153): the media worker checks own uploads in quarantine before anything can
 * reach the library. Per upload: stored size, magic bytes, ffprobe with a FORCED demuxer and
 * only the file protocol (no playlists, no network, no image patterns), the stream verdict,
 * and a decode test. Only then is the file copied into uploads/library/<sha>.<ext> (re-hashed
 * while copying) and registered as a media asset with unreviewed rights.
 */
type Conn = ReturnType<typeof openDatabase>;

const DEMUXER: Record<UploadFormat, string> = {
  jpeg: 'jpeg_pipe',
  png: 'png_pipe',
  webp: 'webp_pipe',
  mp4: 'mov',
  mov: 'mov',
  webm: 'matroska',
  wav: 'wav',
  mp3: 'mp3',
};
/** Seconds of a video that are decoded in the test (the worker runs on a small CPU share). */
const VIDEO_DECODE_SECONDS = 60;
const MAX_ATTEMPTS = 3;

export async function openMediaStorage(): Promise<LocalStorage> {
  if (process.env.BDA_MEDIA_LIBRARY === 'TRUE') {
    return LocalStorage.openMediaLibraryRoot('/bda-library');
  }
  const root = process.env.BDA_MEDIA_TEST_STORAGE_ROOT;
  if (!root) throw new Error('103 media storage root missing');
  return LocalStorage.openIsolatedTestRoot(root);
}

type Run = { code: number | null; stdout: string; stderr: string; timedOut: boolean };

function run(cmd: string, args: string[], timeoutMs: number, maxOut = 1 << 20): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (stdout.length < maxOut) stdout += String(d);
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < 64_000) stderr += String(d);
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || 'spawn failed', timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

const SAFE_INPUT = (format: UploadFormat, path: string) => [
  '-protocol_whitelist',
  'file',
  '-f',
  DEMUXER[format],
  '-i',
  'file:' + path,
];

export async function probeFile(format: UploadFormat, path: string): Promise<ProbeReport | null> {
  const r = await run(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', ...SAFE_INPUT(format, path)],
    60_000,
  );
  if (r.code !== 0 || r.timedOut) return null;
  try {
    return JSON.parse(r.stdout) as ProbeReport;
  } catch {
    return null;
  }
}

/** True when the file decodes without a single error message (images and audio completely). */
export async function decodesCleanly(format: UploadFormat, path: string): Promise<boolean> {
  const kind = UPLOAD_FORMATS[format].kind;
  const r = await run(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-threads',
      '1',
      ...SAFE_INPUT(format, path),
      ...(kind === 'video' ? ['-t', String(VIDEO_DECODE_SECONDS)] : []),
      '-f',
      'null',
      '-',
    ],
    300_000,
  );
  return r.code === 0 && !r.timedOut && r.stderr.trim() === '';
}

async function head(path: string): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, SNIFF_BYTES, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export type UploadOutcome = {
  id: string;
  status: 'accepted' | 'rejected';
  problems: UploadProblem[];
  assetId: string | null;
};

/** Checks one claimed upload and records the decision. Never throws for a bad file. */
export async function processUpload(
  conn: Conn,
  storage: LocalStorage,
  upload: MediaUploadDto,
  worker: string,
): Promise<UploadOutcome> {
  const reject = async (problems: UploadProblem[], verdict: ProbeVerdict | null = null) => {
    await rejectMediaUpload(conn, upload.id, worker, problems, verdict);
    return { id: upload.id, status: 'rejected' as const, problems, assetId: null };
  };
  if (upload.attempts > MAX_ATTEMPTS) return reject(['probe_failed']);
  const quarantineKey = `temp/quarantine/${upload.id}.bin`;
  let file: { path: string; size: number };
  try {
    file = await storage.pathForReading(quarantineKey);
  } catch (error) {
    if (error instanceof StorageError || (error as { code?: string }).code === 'ENOENT') {
      return reject(['size_mismatch']);
    }
    throw error;
  }
  if (file.size !== upload.sizeBytes) return reject(['size_mismatch']);
  if (sniffFormat(await head(file.path)) !== upload.format) return reject(['container_mismatch']);

  const report = await probeFile(upload.format, file.path);
  if (!report) return reject(['probe_failed']);
  const verdict = probeVerdict(upload.format, report);
  if (!verdict.ok) return reject(verdict.problems, verdict);
  if (!(await decodesCleanly(upload.format, file.path))) return reject(['decode_errors'], verdict);
  if (await assetWithSha(conn, upload.sha256)) return reject(['duplicate'], verdict);

  // Publish a re-hashed copy: a file swapped after the checks has another hash and is refused.
  const spec = UPLOAD_FORMATS[upload.format];
  const libraryKey = `library/${upload.sha256}.${spec.extension}`;
  const source = await storage.openForStreaming(quarantineKey);
  let stored;
  try {
    stored = await storage.put(
      'uploads',
      libraryKey,
      source.stream(0, source.size - 1) as AsyncIterable<Uint8Array>,
      {
        maxBytes: spec.maxBytes,
      },
    );
  } catch (error) {
    await source.close();
    if (error instanceof StorageError && error.code === 'file_exists') {
      return reject(['duplicate'], verdict);
    }
    throw error;
  }
  if (stored.sha256 !== upload.sha256 || stored.sizeBytes !== upload.sizeBytes) {
    // The library file is left for the operator; it is never registered.
    return reject(['size_mismatch'], verdict);
  }
  const accepted = await acceptMediaUpload(
    conn,
    upload,
    worker,
    { libraryKey: stored.storageKey, sha256: stored.sha256, sizeBytes: stored.sizeBytes },
    verdict,
  );
  return {
    id: upload.id,
    status: 'accepted',
    problems: [],
    assetId: accepted?.assetId ?? null,
  };
}

/** One worker tick: process every quarantined upload that is due. */
export async function runMediaTick(
  conn: Conn,
  storage: LocalStorage,
  worker: string,
  limit = 10,
): Promise<UploadOutcome[]> {
  const out: UploadOutcome[] = [];
  for (let i = 0; i < limit; i++) {
    const upload = await claimQuarantinedUpload(conn, worker);
    if (!upload) break;
    out.push(await processUpload(conn, storage, upload, worker));
  }
  return out;
}

/** Removes processed quarantine files older than a day (028 cleanup with DB reference check). */
export async function cleanupQuarantine(conn: Conn, storage: LocalStorage) {
  return storage.cleanup('temp', {
    olderThanMs: 24 * 3600 * 1000,
    maxFiles: 100,
    maxDeleteBytes: 8 * 1024 ** 3,
    dryRun: false,
    referenceCheck: async (key) =>
      !key.startsWith('temp/quarantine/') || quarantineKeyInUse(conn, key),
  });
}
