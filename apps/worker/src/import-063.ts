import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FILM_063_MAX_BYTES,
  FILM_063_MAX_MS,
  FILM_063_MIN_MS,
  FILM_063_VARIANTS,
  film063JobId,
  findFilm063,
  openDatabase,
  registerFilm063,
  type Film063Variant,
} from '@bluedotatlas/db/film-063';
import { assertRender046ExecutionEnvironment } from '@bluedotatlas/db/queue-046';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';

/**
 * Roadmap 063: copy ONE privately rendered long film (run-film-063.sh output,
 * mounted read-only at /film) into the private media storage and register it
 * as an unpublished video of a project, for the protected 047 admin player.
 * Streams the file (never buffered), checks it against the renderer receipt
 * and ffprobe, is idempotent per project + SHA-256, never publishes.
 */
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

type Receipt = {
  renderer?: unknown;
  sha256?: unknown;
  bytes?: unknown;
  frames?: unknown;
  publicationAuthorized?: unknown;
};

async function openImportMode(): Promise<{ filmDir: string; storage: LocalStorage }> {
  assertRender046ExecutionEnvironment('pilot_film');
  if (process.env.BDA_RENDER_046_VPS_PILOT_FILM === 'TRUE') {
    if (process.env.BDA_FILM_063_IMPORT !== 'TRUE') {
      throw new Error('explicit BDA_FILM_063_IMPORT=TRUE approval required');
    }
    return { filmDir: '/film', storage: await LocalStorage.openRender046VpsRoot('/bda-media') };
  }
  const storageRoot = process.env.BDA_046_TEST_STORAGE_ROOT;
  const filmDir = process.env.BDA_FILM_063_IMPORT_DIR;
  if (!storageRoot || !filmDir?.startsWith('/')) throw new Error('063 import test roots missing');
  return { filmDir, storage: await LocalStorage.openIsolatedTestRoot(storageRoot) };
}

async function sha256Of(stream: NodeJS.ReadableStream): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Stream contract of the Scene-Director V1 delivery profile; returns the duration. */
export function probeFilm063(file: string): { durationMs: number; frames: number } {
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 1 << 20 },
  );
  if (probe.status !== 0) throw new Error('063 ffprobe failed');
  const data = JSON.parse(probe.stdout) as {
    streams: {
      codec_type: string;
      codec_name: string;
      avg_frame_rate: string;
      width?: number;
      height?: number;
      nb_frames?: string;
    }[];
    format: { duration: string };
  };
  const video = data.streams.filter((s) => s.codec_type === 'video');
  const audio = data.streams.filter((s) => s.codec_type === 'audio');
  const v = video[0];
  if (
    video.length !== 1 ||
    audio.length !== 1 ||
    v?.codec_name !== 'h264' ||
    audio[0]?.codec_name !== 'aac' ||
    v.avg_frame_rate !== '30/1' ||
    v.width !== 1920 ||
    v.height !== 1080
  ) {
    throw new Error('063 stream contract failed (h264 1920x1080 30/1 + aac)');
  }
  const durationMs = Math.round(Number(data.format.duration) * 1000);
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs < FILM_063_MIN_MS ||
    durationMs > FILM_063_MAX_MS
  ) {
    throw new Error('063 film duration outside 1-12 min');
  }
  return { durationMs, frames: Number(v.nb_frames) };
}

export async function importFilm063(projectId: string, variant: string) {
  if (!UUID.test(projectId))
    throw new Error('063 project id must be a UUID (see the admin project URL)');
  if (!FILM_063_VARIANTS.includes(variant as Film063Variant))
    throw new Error('063 unknown variant ' + variant);
  const { filmDir, storage } = await openImportMode();
  const file = join(filmDir, 'scene-v1.mp4');
  const receipt = JSON.parse(readFileSync(file + '.receipt.json', 'utf8')) as Receipt;
  const st = lstatSync(file);
  if (
    receipt.renderer !== 'scene-v1' ||
    receipt.publicationAuthorized !== false ||
    typeof receipt.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(receipt.sha256) ||
    !st.isFile() ||
    st.isSymbolicLink() ||
    st.size !== receipt.bytes
  ) {
    throw new Error('063 film or receipt invalid (renderer, privacy flag, size)');
  }
  if (st.size > FILM_063_MAX_BYTES)
    throw new Error('063 film larger than the 512 MiB private storage limit');
  const sha256 = await sha256Of(createReadStream(file));
  if (sha256 !== receipt.sha256)
    throw new Error('063 film SHA-256 differs from its render receipt');
  const { durationMs, frames } = probeFilm063(file);
  if (Number.isInteger(receipt.frames) && Number.isFinite(frames) && frames !== receipt.frames) {
    throw new Error('063 frame count differs from the render receipt');
  }
  process.stdout.write(
    `063 IMPORT FILM OK: ${(st.size / 1024 ** 2).toFixed(0)} MiB, ${(durationMs / 60000).toFixed(2)} min, SHA ${sha256.slice(0, 12)}…\n`,
  );

  const connection = openDatabase();
  try {
    const known = await findFilm063(connection.pool, projectId, sha256);
    if (known) {
      process.stdout.write(`063 IMPORT ALREADY DONE: video ${known.videoId}\n`);
      return { ...known, created: false };
    }
    const jobId = film063JobId(sha256, projectId);
    const key = `jobs/${jobId}.mp4`;
    try {
      const stored = await storage.put('rendered', key, createReadStream(file), {
        maxBytes: FILM_063_MAX_BYTES,
      });
      if (stored.sha256 !== sha256) throw new Error('063 film changed while copying');
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== 'file_exists') throw error;
      // Left by an interrupted earlier import: reuse only if byte-identical.
      const opened = await storage.openForStreaming('rendered/' + key);
      if ((await sha256Of(opened.stream(0, opened.size - 1))) !== sha256) {
        throw new Error('063 conflicting stored film');
      }
    }
    const result = await registerFilm063(connection, {
      projectId,
      variant: variant as Film063Variant,
      sha256,
      sizeBytes: st.size,
      durationMs,
    });
    process.stdout.write(
      `063 IMPORT PASS: video ${result.videoId} (private, unreviewed, unpublished)\n`,
    );
    return result;
  } finally {
    await connection.pool.end();
  }
}
