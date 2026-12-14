import {
  CACHE_MAX_BYTES,
  cacheKeyFor,
  FETCH_TEMP_TTL_HOURS,
  type MediaCacheReason,
} from '@bluedotatlas/core/media-cache';
import { probeVerdict, sniffFormat } from '@bluedotatlas/core/media-upload';
import {
  cacheEntriesToVerify,
  cacheKeyInUse,
  claimCacheCheck,
  expireUnreferencedCache,
  markCacheMissing,
  markCacheVerified,
  quarantineKeyInUse,
  recordCacheFailure,
  recordCacheReady,
  type openDatabase,
} from '@bluedotatlas/db';
import { LocalStorage, StorageError } from '@bluedotatlas/storage';
import { decodesCleanly, probeFile } from './media-103.js';
import { hashStoredFile, headOf } from './media-fetch-105.js';

/**
 * Roadmap 105 (DEC-155): the media worker's cache part (no internet). Downloaded provider
 * files get the same checks as uploads (103: magic bytes, ffprobe with a forced demuxer,
 * stream verdict, decode test) before a re-hashed copy is published as
 * cache/media/<sha256>.<ext>. Ready files are verified again (size and SHA-256); a missing or
 * changed file goes back to the fetch queue. Unreferenced files expire.
 */
type Conn = ReturnType<typeof openDatabase>;

export type CacheCheckOutcome = {
  assetId: string;
  result: 'ready' | 'reused' | 'retry' | 'failed';
  reason: MediaCacheReason | null;
};

export async function runCacheCheckTick(
  conn: Conn,
  storage: LocalStorage,
  worker: string,
  limit = 5,
): Promise<CacheCheckOutcome[]> {
  const out: CacheCheckOutcome[] = [];
  for (let i = 0; i < limit; i++) {
    const entry = await claimCacheCheck(conn, worker);
    if (!entry) break;
    const fail = async (reason: MediaCacheReason) => {
      await recordCacheFailure(conn, entry.assetId, worker, reason);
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
    out.push(
      await (async (): Promise<CacheCheckOutcome> => {
        const { fetchKey, sha256, sizeBytes, format } = entry;
        if (!fetchKey || !sha256 || !sizeBytes || !format) return fail('file_missing');
        let file: { path: string; size: number };
        try {
          file = await storage.pathForReading(fetchKey);
        } catch {
          return fail('file_missing');
        }
        if (file.size !== sizeBytes) return fail('file_changed');
        if (sniffFormat(await headOf(file.path)) !== format) return fail('unsupported_format');
        const report = await probeFile(format, file.path);
        if (!report) return fail('probe_failed');
        const verdict = probeVerdict(format, report);
        if (!verdict.ok) return fail('probe_failed');
        if (!(await decodesCleanly(format, file.path))) return fail('decode_errors');

        const key = cacheKeyFor(sha256, format);
        const source = await storage.openForStreaming(fetchKey);
        try {
          const stored = await storage.put(
            'cache',
            key.slice('cache/'.length),
            source.stream(0, source.size - 1) as AsyncIterable<Uint8Array>,
            { maxBytes: CACHE_MAX_BYTES },
          );
          if (stored.sha256 !== sha256 || stored.sizeBytes !== sizeBytes)
            return fail('file_changed');
          await recordCacheReady(conn, entry.assetId, worker, {
            cacheKey: stored.storageKey,
            sha256,
            sizeBytes,
            format,
            reused: false,
          });
          return { assetId: entry.assetId, result: 'ready', reason: null };
        } catch (error) {
          await source.close();
          if (error instanceof StorageError && error.code === 'file_exists') {
            // The same bytes are already published: reuse them only if they still match.
            const existing = await hashStoredFile(storage, key);
            if (existing?.sha256 !== sha256) return fail('file_changed');
            await recordCacheReady(conn, entry.assetId, worker, {
              cacheKey: key,
              sha256,
              sizeBytes,
              format,
              reused: true,
            });
            return { assetId: entry.assetId, result: 'reused', reason: null };
          }
          throw error;
        }
      })(),
    );
  }
  return out;
}

export type VerifyOutcome = { assetId: string; result: 'ok' | 'file_missing' | 'file_changed' };

/** Checks ready files (size and SHA-256); missing or changed ones are fetched again. */
export async function verifyCache(
  conn: Conn,
  storage: LocalStorage,
  limit = 20,
  olderThanMs = 24 * 3600 * 1000,
): Promise<VerifyOutcome[]> {
  const out: VerifyOutcome[] = [];
  for (const entry of await cacheEntriesToVerify(conn, limit, olderThanMs)) {
    const stored = entry.cacheKey ? await hashStoredFile(storage, entry.cacheKey) : null;
    const result: VerifyOutcome['result'] = !stored
      ? 'file_missing'
      : stored.size !== entry.sizeBytes || stored.sha256 !== entry.sha256
        ? 'file_changed'
        : 'ok';
    if (result === 'ok') await markCacheVerified(conn, entry.assetId);
    else await markCacheMissing(conn, entry.assetId, result);
    out.push({ assetId: entry.assetId, result });
  }
  return out;
}

/**
 * Expiry: unreferenced entries unused for the TTL become expired; then 028 cleanup removes
 * cache/media files no ready entry uses and temp/fetch files no downloaded entry uses. MP4
 * files are never removed by 028 cleanup (DEC-083) and stay until a reviewed MP4 retention.
 */
export async function expireAndCleanCache(conn: Conn, storage: LocalStorage) {
  const expired = await expireUnreferencedCache(conn);
  const cache = await storage.cleanup('cache', {
    olderThanMs: 3600 * 1000,
    maxFiles: 100,
    maxDeleteBytes: 8 * 1024 ** 3,
    dryRun: false,
    referenceCheck: async (key) => !key.startsWith('cache/media/') || cacheKeyInUse(conn, key),
  });
  const temp = await storage.cleanup('temp', {
    olderThanMs: FETCH_TEMP_TTL_HOURS * 3600 * 1000,
    maxFiles: 100,
    maxDeleteBytes: 8 * 1024 ** 3,
    dryRun: false,
    referenceCheck: async (key) =>
      key.startsWith('temp/fetch/')
        ? cacheKeyInUse(conn, key)
        : key.startsWith('temp/quarantine/')
          ? quarantineKeyInUse(conn, key)
          : true,
  });
  return { expired, removed: [...cache.removed, ...temp.removed] };
}
