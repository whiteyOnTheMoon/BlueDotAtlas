import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  DEFAULT_UPLOAD_QUOTA_BYTES,
  MAX_UPLOAD_BYTES,
  precheckUpload,
  safeDisplayName,
  SNIFF_BYTES,
  UPLOAD_FORMATS,
  UPLOAD_PROBLEM_LABELS,
} from '@bluedotatlas/core/media-upload';
import { listMediaUploads, mediaUploadUsage, recordQuarantinedUpload } from '@bluedotatlas/db/api';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';
import { sameOrigin } from './admin-auth';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 103 (DEC-153): own media uploads. The browser sends the raw file (no multipart);
 * the route checks size, signature and declared type BEFORE storing, streams the bytes into
 * temp/quarantine/<id>.bin (never into a library or renderer path) and records the upload as
 * `quarantined`. The media worker decides about the library. Admin and same origin only.
 */
export async function openUploadStorage(): Promise<LocalStorage> {
  if (process.env.BDA_MEDIA_LIBRARY === 'TRUE') {
    return LocalStorage.openMediaLibraryRoot('/bda-library');
  }
  const root = process.env.BDA_MEDIA_TEST_STORAGE_ROOT;
  if (!root) throw new Error('103 upload storage not configured');
  return LocalStorage.openIsolatedTestRoot(root);
}

function quota() {
  const raw = Number(process.env.BDA_MEDIA_UPLOAD_QUOTA_BYTES);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : DEFAULT_UPLOAD_QUOTA_BYTES;
}

/** Reads the first bytes for the signature check and hands back an iterable of the whole body. */
async function peek(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const buffered: Uint8Array[] = [];
  let have = 0;
  let done = false;
  while (have < SNIFF_BYTES) {
    const next = await reader.read();
    if (next.done) {
      done = true;
      break;
    }
    buffered.push(next.value);
    have += next.value.byteLength;
  }
  const head = new Uint8Array(Math.min(have, SNIFF_BYTES));
  let offset = 0;
  for (const part of buffered) {
    if (offset >= head.length) break;
    const take = part.subarray(0, head.length - offset);
    head.set(take, offset);
    offset += take.byteLength;
  }
  async function* all() {
    for (const part of buffered) yield part;
    if (done) return;
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  }
  return { head, stream: all(), cancel: () => reader.cancel().catch(() => undefined) };
}

const problemOf = (code: keyof typeof UPLOAD_PROBLEM_LABELS, status: number) =>
  problem(status, code, UPLOAD_PROBLEM_LABELS[code]);

export async function uploadMediaRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (!sameOrigin(request)) return problem(403, 'forbidden_origin', 'Same-origin request required');
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Upload does not accept query parameters', 'query');
  }
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.get('content-length') || !Number.isSafeInteger(length) || length < 0) {
    return problem(411, 'length_required', 'Content-Length required');
  }
  if (length === 0 || !request.body) return problemOf('empty', 400);
  if (length > MAX_UPLOAD_BYTES) return problemOf('too_large', 413);
  const rawName = request.headers.get('x-file-name') ?? '';
  let name: string;
  try {
    name = safeDisplayName(decodeURIComponent(rawName));
  } catch {
    return problem(400, 'invalid_input', 'Invalid file name', 'x-file-name');
  }
  const declaredMime = (request.headers.get('content-type') ?? '').slice(0, 100);
  const body = await peek(request.body);
  const check = precheckUpload({ declaredMime, sizeBytes: length, head: body.head });
  if (check.problems.length || !check.format) {
    await body.cancel();
    const first = check.problems[0] ?? 'unknown_format';
    return problemOf(first, first === 'too_large' ? 413 : 415);
  }
  const format = check.format;
  return databaseAction(async (connection) => {
    if ((await mediaUploadUsage(connection)) + length > quota()) {
      await body.cancel();
      return problemOf('quota_exceeded', 507);
    }
    const id = randomUUID();
    let stored;
    try {
      const storage = await openUploadStorage();
      stored = await storage.put('temp', `quarantine/${id}.bin`, body.stream, {
        maxBytes: Math.min(length, UPLOAD_FORMATS[format].maxBytes),
      });
    } catch (error) {
      await body.cancel();
      if (error instanceof StorageError) {
        if (error.code === 'file_too_large') return problemOf('too_large', 413);
        if (error.code === 'storage_budget') return problemOf('quota_exceeded', 507);
      }
      return problem(503, 'storage_unavailable', 'Upload storage temporarily unavailable');
    }
    if (stored.sizeBytes !== length) {
      // Truncated request: the quarantine file stays unregistered and is cleaned up later.
      return problem(400, 'incomplete_upload', 'The upload was incomplete');
    }
    const upload = await recordQuarantinedUpload(connection, {
      id,
      displayName: name,
      declaredMime,
      format,
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
    });
    return result({ upload }, 202);
  });
}

export async function listMediaUploadsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Route does not accept query parameters', 'query');
  }
  return databaseAction(async (connection) =>
    result({
      uploads: await listMediaUploads(connection, 100),
      usageBytes: await mediaUploadUsage(connection),
      quotaBytes: quota(),
      maxBytes: MAX_UPLOAD_BYTES,
      formats: Object.entries(UPLOAD_FORMATS).map(([id, f]) => ({
        id,
        label: f.label,
        mimeType: f.mimeType,
        kind: f.kind,
        maxBytes: f.maxBytes,
      })),
    }),
  );
}

export function rejectUploadMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
