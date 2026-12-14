import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import {
  CACHE_MAX_BYTES,
  cacheKeyFor,
  type MediaCacheReason,
} from '@bluedotatlas/core/media-cache';
import { sniffFormat, SNIFF_BYTES, type UploadFormat } from '@bluedotatlas/core/media-upload';
import {
  claimCacheFetch,
  readyCacheFileWithSha,
  recordCacheDownloaded,
  recordCacheFailure,
  recordCacheReady,
  type ClaimedCacheEntry,
  type openDatabase,
} from '@bluedotatlas/db';
import {
  MediaProviderError,
  MediaRegistry,
  nasaImagesAdapter,
  wikimediaCommonsAdapter,
} from '@bluedotatlas/providers/media';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';

/**
 * Roadmap 105 (DEC-155): `media-fetch` downloads requested provider files into temp/fetch with
 * the shared bounded HTTP layer (098: provider host allowlist, size limit, SHA-256 while
 * streaming). Before downloading it reuses a checked file with the asset's known hash, so the
 * same file is never fetched twice. The media worker (no internet) checks the download.
 */
type Conn = ReturnType<typeof openDatabase>;

export function fetchRegistry() {
  return new MediaRegistry([nasaImagesAdapter, wikimediaCommonsAdapter], {
    env: process.env,
    timeoutMs: 10 * 60_000,
  });
}

/** SHA-256 and size of a stored file, or null when it is not there (any read problem). */
export async function hashStoredFile(storage: LocalStorage, storageKey: string) {
  let opened;
  try {
    opened = await storage.openForStreaming(storageKey);
  } catch {
    return null;
  }
  const hash = createHash('sha256');
  if (opened.size === 0) {
    await opened.close();
    return { sha256: hash.digest('hex'), size: 0 };
  }
  for await (const chunk of opened.stream(0, opened.size - 1) as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
  }
  return { sha256: hash.digest('hex'), size: opened.size };
}

export async function headOf(path: string) {
  const handle = await open(path, 'r');
  try {
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, SNIFF_BYTES, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export type FetchOutcome = {
  assetId: string;
  result: 'reused' | 'downloaded' | 'retry' | 'failed';
  reason: MediaCacheReason | null;
};

function providerReason(error: MediaProviderError): MediaCacheReason {
  if (error.code === 'not_found') return 'provider_not_found';
  if (error.code === 'rate_limited') return 'rate_limited';
  if (error.code === 'too_large') return 'too_large';
  return 'provider_error';
}

/** Reuses an existing checked file with this hash (same asset earlier, or another asset). */
async function tryReuse(
  conn: Conn,
  storage: LocalStorage,
  entry: ClaimedCacheEntry,
  worker: string,
): Promise<boolean> {
  const sha = entry.assetSha256 ?? entry.sha256;
  if (!sha) return false;
  const candidates: { cacheKey: string; format: UploadFormat }[] = [];
  const other = await readyCacheFileWithSha(conn, sha);
  if (other) candidates.push(other);
  if (entry.format)
    candidates.push({ cacheKey: cacheKeyFor(sha, entry.format), format: entry.format });
  for (const c of candidates) {
    const stored = await hashStoredFile(storage, c.cacheKey);
    if (stored && stored.sha256 === sha && stored.size > 0) {
      return recordCacheReady(conn, entry.assetId, worker, {
        cacheKey: c.cacheKey,
        sha256: sha,
        sizeBytes: stored.size,
        format: c.format,
        reused: true,
      });
    }
  }
  return false;
}

export async function processFetch(
  conn: Conn,
  storage: LocalStorage,
  registry: MediaRegistry,
  entry: ClaimedCacheEntry,
  worker: string,
): Promise<FetchOutcome> {
  const fail = async (reason: MediaCacheReason, retryAfterMs?: number) => {
    await recordCacheFailure(conn, entry.assetId, worker, reason, retryAfterMs);
    const now = await conn.pool.query<{ status: string }>(
      'SELECT status FROM media_cache WHERE asset_id = $1',
      [entry.assetId],
    );
    return {
      assetId: entry.assetId,
      result: now.rows[0]?.status === 'failed' ? ('failed' as const) : ('retry' as const),
      reason,
    };
  };
  if (await tryReuse(conn, storage, entry, worker)) {
    return { assetId: entry.assetId, result: 'reused', reason: null };
  }

  let renditionId: string;
  try {
    const details = await registry.details(entry.provider, entry.providerAssetId);
    // The largest rendition: the one the library asset was registered from (099/101).
    const rendition = details.renditions[0];
    if (!rendition) return fail('provider_not_found');
    renditionId = rendition.id;
  } catch (error) {
    if (error instanceof MediaProviderError) {
      return fail(
        providerReason(error),
        (error.toJSON().retryAfterSeconds ?? 0) * 1000 || undefined,
      );
    }
    throw error;
  }

  const id = randomUUID();
  const body = new PassThrough();
  // A failed download destroys the stream; storage sees it through the iterator, never as an
  // unhandled 'error' event that would take the worker down.
  body.on('error', () => undefined);
  const sink = async (chunk: Uint8Array) => {
    if (!body.write(chunk)) await new Promise<void>((r) => body.once('drain', () => r()));
  };
  const [stored, downloaded] = await Promise.allSettled([
    storage.put('temp', `fetch/${id}.bin`, body as AsyncIterable<Uint8Array>, {
      maxBytes: CACHE_MAX_BYTES,
    }),
    registry
      .download(entry.provider, entry.providerAssetId, renditionId, sink, CACHE_MAX_BYTES)
      .then(
        (r) => {
          body.end();
          return r;
        },
        (e: unknown) => {
          body.destroy(e instanceof Error ? e : new Error('download failed'));
          throw e;
        },
      ),
  ]);
  if (
    stored.status === 'rejected' &&
    stored.reason instanceof StorageError &&
    stored.reason.code === 'file_too_large'
  ) {
    return fail('too_large');
  }
  if (downloaded.status === 'rejected') {
    const error = downloaded.reason as unknown;
    if (error instanceof MediaProviderError) {
      return fail(
        providerReason(error),
        (error.toJSON().retryAfterSeconds ?? 0) * 1000 || undefined,
      );
    }
    return fail('provider_error');
  }
  if (stored.status === 'rejected') throw stored.reason;
  const file = stored.value;
  // Length and hash: what was written is exactly what the provider sent.
  if (file.sizeBytes !== downloaded.value.sizeBytes || file.sha256 !== downloaded.value.sha256) {
    return fail('provider_error');
  }
  if (file.sizeBytes === 0) return fail('empty_file');
  const expected = entry.assetSha256;
  if (expected && expected !== file.sha256) return fail('hash_mismatch');
  const { path } = await storage.pathForReading(file.storageKey);
  const format = sniffFormat(await headOf(path));
  if (!format) return fail('unsupported_format');
  // Same bytes already checked for another asset: no second check, no second copy.
  const existing = await readyCacheFileWithSha(conn, file.sha256);
  if (existing) {
    const again = await hashStoredFile(storage, existing.cacheKey);
    if (again?.sha256 === file.sha256) {
      await recordCacheReady(conn, entry.assetId, worker, {
        cacheKey: existing.cacheKey,
        sha256: file.sha256,
        sizeBytes: file.sizeBytes,
        format: existing.format,
        reused: true,
      });
      return { assetId: entry.assetId, result: 'reused', reason: null };
    }
  }
  const ok = await recordCacheDownloaded(conn, entry.assetId, worker, {
    renditionId,
    fetchKey: file.storageKey,
    sha256: file.sha256,
    sizeBytes: file.sizeBytes,
    format,
  });
  return { assetId: entry.assetId, result: ok ? 'downloaded' : 'retry', reason: null };
}

export async function runFetchTick(
  conn: Conn,
  storage: LocalStorage,
  registry: MediaRegistry,
  worker: string,
  limit = 5,
): Promise<FetchOutcome[]> {
  const out: FetchOutcome[] = [];
  for (let i = 0; i < limit; i++) {
    const entry = await claimCacheFetch(conn, worker);
    if (!entry) break;
    out.push(await processFetch(conn, storage, registry, entry, worker));
  }
  return out;
}
