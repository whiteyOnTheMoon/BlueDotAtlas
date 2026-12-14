import {
  fetchBackoffMs,
  isRetryable,
  MAX_FETCH_ATTEMPTS,
  UNREFERENCED_TTL_DAYS,
  type MediaCacheReason,
  type MediaCacheStatus,
} from '@bluedotatlas/core/media-cache';
import type { UploadFormat } from '@bluedotatlas/core/media-upload';
import { MediaAssetNotFound } from './media-asset-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 105 (DEC-155): the media cache queue. `media-fetch` (internet) claims requested
 * entries and downloads them; the media worker (no internet) checks downloaded entries and
 * publishes them as ready. Every state change is guarded by the lease holder. Own uploads are
 * already in the library and are never cached.
 */
type Conn = ReturnTypeOfOpenDatabase;
type Queryable = { query: Conn['pool']['query'] };

export const OWN_UPLOAD = 'own_upload';
const LEASE_MS = 15 * 60_000;

export type MediaCacheDto = {
  assetId: string;
  status: MediaCacheStatus;
  renditionId: string | null;
  fetchKey: string | null;
  cacheKey: string | null;
  format: UploadFormat | null;
  sha256: string | null;
  sizeBytes: number | null;
  reason: MediaCacheReason | null;
  attempts: number;
  nextAttemptAt: string;
  requestedAt: string;
  readyAt: string | null;
  lastUsedAt: string | null;
  verifiedAt: string | null;
  reuseCount: number;
  /** Approved for at least one project: never expires. */
  referenced: boolean;
};

/** A claimed entry with what the worker needs about its asset. */
export type ClaimedCacheEntry = MediaCacheDto & {
  provider: string;
  providerAssetId: string;
  assetSha256: string | null;
};

type Row = {
  asset_id: string;
  status: MediaCacheStatus;
  rendition_id: string | null;
  fetch_key: string | null;
  cache_key: string | null;
  format: UploadFormat | null;
  sha256: string | null;
  size_bytes: string | number | null;
  reason: MediaCacheReason | null;
  attempts: number;
  next_attempt_at: Date;
  requested_at: Date;
  ready_at: Date | null;
  last_used_at: Date | null;
  verified_at: Date | null;
  reuse_count: number;
  referenced: boolean;
  provider?: string;
  provider_asset_id?: string;
  asset_sha256?: string | null;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

function dto(r: Row): MediaCacheDto {
  return {
    assetId: r.asset_id,
    status: r.status,
    renditionId: r.rendition_id,
    fetchKey: r.fetch_key,
    cacheKey: r.cache_key,
    format: r.format,
    sha256: r.sha256,
    sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
    reason: r.reason,
    attempts: r.attempts,
    nextAttemptAt: new Date(r.next_attempt_at).toISOString(),
    requestedAt: new Date(r.requested_at).toISOString(),
    readyAt: iso(r.ready_at),
    lastUsedAt: iso(r.last_used_at),
    verifiedAt: iso(r.verified_at),
    reuseCount: r.reuse_count,
    referenced: r.referenced,
  };
}

const SELECT = `
  SELECT c.*, a.provider, a.provider_asset_id, a.file_sha256 AS asset_sha256,
    EXISTS (SELECT 1 FROM project_media pm
            WHERE pm.asset_id = c.asset_id AND pm.decision = 'approved') AS referenced
  FROM media_cache c JOIN media_assets a ON a.id = c.asset_id`;

async function one(db: Queryable, assetId: string) {
  const r = await db.query<Row>(`${SELECT} WHERE c.asset_id = $1::uuid`, [assetId]);
  return r.rows[0] ? dto(r.rows[0]) : null;
}

export async function getMediaCache({ pool }: Conn, assetId: string) {
  return one(pool, assetId);
}

export async function listMediaCache({ pool }: Conn, status?: MediaCacheStatus) {
  const r = await pool.query<Row>(
    `${SELECT} WHERE ($1::text IS NULL OR c.status = $1) ORDER BY c.requested_at DESC LIMIT 200`,
    [status ?? null],
  );
  const counts = await pool.query<{ status: MediaCacheStatus; n: number; bytes: string | null }>(
    `SELECT status, count(*)::integer AS n, sum(size_bytes)::text AS bytes FROM media_cache
     WHERE status = ANY(ARRAY['requested','downloaded','ready','failed','expired'])
     GROUP BY status`,
  );
  return {
    entries: r.rows.map(dto),
    counts: Object.fromEntries(counts.rows.map((c) => [c.status, c.n])) as Partial<
      Record<MediaCacheStatus, number>
    >,
    readyBytes: Number(counts.rows.find((c) => c.status === 'ready')?.bytes ?? 0),
  };
}

/**
 * Puts provider assets in the fetch queue. Ready, requested and downloaded entries stay as
 * they are (no second download); failed and expired ones are requested again. Own uploads
 * are skipped (they are in the library already).
 */
export async function requestMediaCache({ pool }: Conn, assetIds: string[]) {
  const found = await pool.query<{ id: string; provider: string }>(
    'SELECT id, provider FROM media_assets WHERE id = ANY($1::uuid[])',
    [assetIds],
  );
  if (found.rowCount !== new Set(assetIds).size) throw new MediaAssetNotFound();
  const ids = found.rows.filter((r) => r.provider !== OWN_UPLOAD).map((r) => r.id);
  if (ids.length) {
    await pool.query(
      `INSERT INTO media_cache (asset_id) SELECT x FROM unnest($1::uuid[]) AS x
       ON CONFLICT (asset_id) DO UPDATE
         SET status = 'requested', attempts = 0, reason = NULL, next_attempt_at = now(),
             fetch_key = NULL, locked_until = NULL, locked_by = NULL, requested_at = now(),
             updated_at = now()
         WHERE media_cache.status IN ('failed', 'expired')`,
      [ids],
    );
  }
  return {
    requested: ids,
    skippedOwnUploads: found.rows.filter((r) => r.provider === OWN_UPLOAD).map((r) => r.id),
  };
}

async function claim(conn: Conn, status: 'requested' | 'downloaded', worker: string) {
  const r = await conn.pool.query<{ asset_id: string }>(
    `UPDATE media_cache SET locked_until = now() + $3::integer * interval '1 millisecond',
       locked_by = $2, attempts = attempts + CASE WHEN $1 = 'requested' THEN 1 ELSE 0 END,
       updated_at = now()
     WHERE asset_id = (
       SELECT asset_id FROM media_cache
       WHERE status = $1 AND next_attempt_at <= now()
         AND (locked_until IS NULL OR locked_until < now())
       ORDER BY next_attempt_at, asset_id LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING asset_id`,
    [status, worker, LEASE_MS],
  );
  const id = r.rows[0]?.asset_id;
  if (!id) return null;
  const row = await conn.pool.query<Row>(`${SELECT} WHERE c.asset_id = $1::uuid`, [id]);
  const x = row.rows[0]!;
  return {
    ...dto(x),
    provider: x.provider!,
    providerAssetId: x.provider_asset_id!,
    assetSha256: x.asset_sha256 ?? null,
  } satisfies ClaimedCacheEntry;
}

/** `media-fetch`: the next entry to download (lease, attempts + 1). */
export const claimCacheFetch = (conn: Conn, worker: string) => claim(conn, 'requested', worker);
/** Media worker: the next downloaded file to check. */
export const claimCacheCheck = (conn: Conn, worker: string) => claim(conn, 'downloaded', worker);

async function guarded(
  conn: Conn,
  assetId: string,
  worker: string,
  from: string[],
  set: string,
  params: unknown[],
) {
  const r = await conn.pool.query(
    `UPDATE media_cache SET ${set}, locked_until = NULL, locked_by = NULL, updated_at = now()
     WHERE asset_id = $1::uuid AND locked_by = $2 AND status = ANY($3::text[])`,
    [assetId, worker, from, ...params],
  );
  return (r.rowCount ?? 0) === 1;
}

/** The download is in temp/fetch, length and hash known. */
export function recordCacheDownloaded(
  conn: Conn,
  assetId: string,
  worker: string,
  file: {
    renditionId: string;
    fetchKey: string;
    sha256: string;
    sizeBytes: number;
    format: UploadFormat;
  },
) {
  return guarded(
    conn,
    assetId,
    worker,
    ['requested'],
    `status = 'downloaded', rendition_id = $4, fetch_key = $5, sha256 = $6, size_bytes = $7,
     format = $8, reason = NULL`,
    [file.renditionId, file.fetchKey, file.sha256, file.sizeBytes, file.format],
  );
}

/** A checked file with this hash already in the cache (another asset or an earlier fetch). */
export async function readyCacheFileWithSha({ pool }: Conn, sha256: string) {
  const r = await pool.query<{ cache_key: string; format: UploadFormat; size_bytes: string }>(
    `SELECT cache_key, format, size_bytes FROM media_cache
     WHERE sha256 = $1 AND status = 'ready' ORDER BY ready_at LIMIT 1`,
    [sha256],
  );
  const row = r.rows[0];
  return row
    ? { cacheKey: row.cache_key, format: row.format, sizeBytes: Number(row.size_bytes) }
    : null;
}

/**
 * The file is checked and in cache/media. Sets the asset's SHA-256 and size when they were
 * unknown (the first file version); a different known hash is refused by the caller first.
 */
export async function recordCacheReady(
  conn: Conn,
  assetId: string,
  worker: string,
  file: {
    cacheKey: string;
    sha256: string;
    sizeBytes: number;
    format: UploadFormat;
    reused: boolean;
  },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `UPDATE media_cache SET status = 'ready', cache_key = $4, sha256 = $5, size_bytes = $6,
         format = $7, fetch_key = NULL, reason = NULL, attempts = 0, ready_at = now(),
         verified_at = now(), reuse_count = reuse_count + CASE WHEN $8 THEN 1 ELSE 0 END,
         locked_until = NULL, locked_by = NULL, updated_at = now()
       WHERE asset_id = $1::uuid AND locked_by = $2 AND status = ANY($3::text[])`,
      [
        assetId,
        worker,
        ['requested', 'downloaded'],
        file.cacheKey,
        file.sha256,
        file.sizeBytes,
        file.format,
        file.reused,
      ],
    );
    if (r.rowCount !== 1) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `UPDATE media_assets SET file_sha256 = $2, size_bytes = COALESCE(size_bytes, $3),
         updated_at = now()
       WHERE id = $1::uuid AND file_sha256 IS NULL`,
      [assetId, file.sha256, file.sizeBytes],
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * A failed attempt: transient reasons go back to the queue with back-off until the attempts
 * are used up; everything else fails at once (an operator can request it again).
 */
export async function recordCacheFailure(
  conn: Conn,
  assetId: string,
  worker: string,
  reason: MediaCacheReason,
  retryAfterMs?: number,
) {
  const entry = await one(conn.pool, assetId);
  if (!entry) return false;
  const retry = isRetryable(reason) && entry.attempts < MAX_FETCH_ATTEMPTS;
  if (retry) {
    const wait = Math.max(fetchBackoffMs(entry.attempts), retryAfterMs ?? 0);
    return guarded(
      conn,
      assetId,
      worker,
      ['requested', 'downloaded'],
      `status = 'requested', reason = $4, fetch_key = NULL,
       next_attempt_at = now() + $5::integer * interval '1 millisecond'`,
      [reason, wait],
    );
  }
  return guarded(
    conn,
    assetId,
    worker,
    ['requested', 'downloaded'],
    `status = 'failed', fetch_key = NULL,
     reason = CASE WHEN $4 IN ('provider_error','rate_limited','file_missing','file_changed')
                   THEN 'attempts_exhausted' ELSE $4 END`,
    [reason],
  );
}

/** Ready entries whose file should be checked again (oldest check first). */
export async function cacheEntriesToVerify({ pool }: Conn, limit = 20, olderThanMs = 3_600_000) {
  const r = await pool.query<Row>(
    `${SELECT} WHERE c.status = 'ready'
       AND (c.verified_at IS NULL OR c.verified_at < now() - $2::integer * interval '1 millisecond')
     ORDER BY c.verified_at NULLS FIRST LIMIT $1`,
    [limit, olderThanMs],
  );
  return r.rows.map(dto);
}

export async function markCacheVerified({ pool }: Conn, assetId: string) {
  await pool.query(
    `UPDATE media_cache SET verified_at = now(), updated_at = now()
     WHERE asset_id = $1::uuid AND status = 'ready'`,
    [assetId],
  );
}

/**
 * The ready file is missing or changed: back to the fetch queue at once (controlled re-fetch;
 * the expected SHA-256 stays the asset's, so a different file is refused).
 */
export async function markCacheMissing(
  { pool }: Conn,
  assetId: string,
  reason: 'file_missing' | 'file_changed',
) {
  const r = await pool.query(
    `UPDATE media_cache SET status = 'requested', reason = $2, attempts = 0, cache_key = NULL,
       next_attempt_at = now(), locked_until = NULL, locked_by = NULL, updated_at = now()
     WHERE asset_id = $1::uuid AND status = 'ready'`,
    [assetId, reason],
  );
  return (r.rowCount ?? 0) === 1;
}

/** Unreferenced ready entries unused for the TTL become expired (their file may be removed). */
export async function expireUnreferencedCache({ pool }: Conn, ttlDays = UNREFERENCED_TTL_DAYS) {
  const r = await pool.query<{ asset_id: string }>(
    `UPDATE media_cache c SET status = 'expired', updated_at = now()
     WHERE c.status = 'ready'
       AND COALESCE(c.last_used_at, c.ready_at) < now() - $1::integer * interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM project_media pm
                       WHERE pm.asset_id = c.asset_id AND pm.decision = 'approved')
     RETURNING c.asset_id`,
    [ttlDays],
  );
  return r.rows.map((x) => x.asset_id);
}

/** Cleanup guard (028): a key is protected while a ready or downloaded entry uses it. */
export async function cacheKeyInUse({ pool }: Conn, storageKey: string) {
  const r = await pool.query(
    `SELECT 1 FROM media_cache WHERE (status = 'ready' AND cache_key = $1)
       OR (status = 'downloaded' AND fetch_key = $1) LIMIT 1`,
    [storageKey],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function touchMediaCache({ pool }: Conn, assetId: string) {
  await pool.query(
    `UPDATE media_cache SET last_used_at = now() WHERE asset_id = $1::uuid AND status = 'ready'`,
    [assetId],
  );
}
