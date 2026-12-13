import { randomUUID } from 'node:crypto';
import { nextFetchAfter, type FetchOutcome } from '@bluedotatlas/core';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 083: scheduling and import of news sources.
 *
 * - A worker claims ONE due, active source with a lease (row lock only while claiming,
 *   `FOR UPDATE SKIP LOCKED`), so two workers never fetch the same source at once.
 * - Every write is fenced by the lease token; a worker whose lease expired records nothing.
 * - Entries are inserted with `ON CONFLICT (source_id, dedupe_key) DO NOTHING`: even two
 *   workers that both hold an entry store it once (duplicate lock in the database).
 * - Failures back off (interval × 2^failures, ≥ Retry-After, ≤ 24 h); see `nextFetchAfter`.
 */
export type SourceClaim = {
  sourceId: string;
  leaseToken: string;
  name: string;
  kind: 'rss' | 'api';
  baseUrl: string;
  apiKeyRef: string | null;
  fetchIntervalMinutes: number;
  failureCount: number;
  etag: string | null;
  lastModified: string | null;
};

export type IngestEntry = {
  dedupeKey: string;
  url: string;
  title: string;
  summary: string | null;
  author: string | null;
  publishedAt: string | null;
  /** 085: provenance details (optional for callers that do not have them). */
  guid?: string | null;
  updatedAt?: string | null;
  language?: string | null;
  credit?: string | null;
};

export type FetchReport = {
  worker: string;
  startedAt: Date;
  durationMs: number;
  outcome: FetchOutcome;
  errorCode?: string | null;
  httpStatus?: number | null;
  feedFormat?: 'rss2' | 'rss1' | 'atom' | null;
  retryAfterSeconds?: number;
  etag?: string | null;
  lastModified?: string | null;
  entries?: IngestEntry[];
};

export type FetchRecord = {
  recorded: boolean;
  runId: string | null;
  entriesTotal: number;
  entriesNew: number;
  nextFetchAt: string | null;
};

const LEASE_MIN_MS = 5_000;
const LEASE_MAX_MS = 600_000;
export const INGEST_MAX_ENTRIES = 500;

const clip = (value: string | null | undefined, max: number) => {
  const text = value?.trim();
  if (!text) return null;
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
};

const code = (value: string | null | undefined) =>
  value && /^[a-z_]{1,40}$/.test(value) ? value : value ? 'internal_error' : null;

/** Only well-formed entries are stored; text is bounded to the table limits. */
export function cleanEntries(entries: readonly IngestEntry[] = []) {
  const out: IngestEntry[] = [];
  const seen = new Set<string>();
  for (const e of entries.slice(0, INGEST_MAX_ENTRIES)) {
    if (!/^[0-9a-f]{64}$/.test(e.dedupeKey) || seen.has(e.dedupeKey)) continue;
    if (typeof e.url !== 'string' || e.url.length > 2048 || !/^https?:\/\//.test(e.url)) continue;
    const title = clip(e.title, 500);
    if (!title) continue;
    const published =
      e.publishedAt && !Number.isNaN(Date.parse(e.publishedAt)) ? e.publishedAt : null;
    seen.add(e.dedupeKey);
    out.push({
      dedupeKey: e.dedupeKey,
      url: e.url,
      title,
      summary: clip(e.summary, 1000),
      author: clip(e.author, 200),
      publishedAt: published,
      guid: clip(e.guid, 1024),
      updatedAt: e.updatedAt && !Number.isNaN(Date.parse(e.updatedAt)) ? e.updatedAt : null,
      language:
        e.language && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/.test(e.language) ? e.language : null,
      credit: clip(e.credit, 200),
    });
  }
  return out;
}

/** Claims the most overdue active source, or null. The lock is held only while claiming. */
export async function claimDueSource(
  { pool }: ReturnTypeOfOpenDatabase,
  leaseMs = 120_000,
): Promise<SourceClaim | null> {
  if (!Number.isInteger(leaseMs) || leaseMs < LEASE_MIN_MS || leaseMs > LEASE_MAX_MS) {
    throw new RangeError('Lease duration must be 5000–600000 ms');
  }
  const leaseToken = randomUUID();
  const result = await pool.query<{
    id: string;
    name: string;
    kind: 'rss' | 'api';
    base_url: string;
    api_key_ref: string | null;
    fetch_interval_minutes: number;
    failure_count: number;
    etag: string | null;
    last_modified: string | null;
  }>(
    `UPDATE news_sources AS s
     SET lease_token = $1::uuid,
         lease_expires_at = NOW() + ($2::integer * INTERVAL '1 millisecond'),
         last_attempt_at = NOW()
     WHERE s.id = (
       SELECT id FROM news_sources
       WHERE active AND deleted_at IS NULL
         AND (next_fetch_at IS NULL OR next_fetch_at <= NOW())
         AND (lease_expires_at IS NULL OR lease_expires_at < NOW())
       ORDER BY next_fetch_at ASC NULLS FIRST, id ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING s.id, s.name, s.kind, s.base_url, s.api_key_ref, s.fetch_interval_minutes,
               s.failure_count, s.etag, s.last_modified`,
    [leaseToken, leaseMs],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    sourceId: row.id,
    leaseToken,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    apiKeyRef: row.api_key_ref,
    fetchIntervalMinutes: row.fetch_interval_minutes,
    failureCount: row.failure_count,
    etag: row.etag,
    lastModified: row.last_modified,
  };
}

/**
 * Records one fetch: the run, new entries (duplicates ignored) and the next due time.
 * Nothing is written if the lease was lost (expired and taken over, or source deleted).
 */
export async function completeSourceFetch(
  { pool }: ReturnTypeOfOpenDatabase,
  claim: Pick<SourceClaim, 'sourceId' | 'leaseToken'>,
  report: FetchReport,
): Promise<FetchRecord> {
  const entries = report.outcome === 'ok' ? cleanEntries(report.entries) : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query<{ fetch_interval_minutes: number; failure_count: number }>(
      `SELECT fetch_interval_minutes, failure_count FROM news_sources
       WHERE id = $1::uuid AND lease_token = $2::uuid AND lease_expires_at > NOW()
         AND deleted_at IS NULL
       FOR UPDATE`,
      [claim.sourceId, claim.leaseToken],
    );
    const source = locked.rows[0];
    if (!source) {
      await client.query('ROLLBACK');
      return { recorded: false, runId: null, entriesTotal: 0, entriesNew: 0, nextFetchAt: null };
    }
    const run = await client.query<{ id: string }>(
      `INSERT INTO source_fetch_runs
         (source_id, worker, started_at, duration_ms, outcome, error_code, http_status,
          feed_format, entries_total, entries_new)
       VALUES ($1::uuid, $2, $3, $4::integer, $5::bda_fetch_outcome, $6, $7::integer, $8,
               $9::integer, 0)
       RETURNING id`,
      [
        claim.sourceId,
        report.worker,
        report.startedAt,
        Math.max(0, Math.round(report.durationMs)),
        report.outcome,
        code(report.errorCode),
        report.httpStatus ?? null,
        report.feedFormat ?? null,
        entries.length,
      ],
    );
    const runId = run.rows[0]!.id;
    let entriesNew = 0;
    if (entries.length) {
      const inserted = await client.query(
        // 085: a known entry is not duplicated; only "last seen" and the publisher's update
        // time move. The first-seen copy (title, link, run) stays the reference for provenance.
        `INSERT INTO source_entries AS n
           (source_id, dedupe_key, url, title, summary, author, published_at, first_run_id,
            guid, language, updated_at, credit, last_run_id)
         SELECT $1::uuid, e."dedupeKey", e.url, e.title, e.summary, e.author,
                e."publishedAt"::timestamptz, $2::uuid, e.guid, e.language,
                e."updatedAt"::timestamptz, e.credit, $2::uuid
         FROM jsonb_to_recordset($3::jsonb) AS e(
           "dedupeKey" text, url text, title text, summary text, author text, "publishedAt" text,
           guid text, language text, "updatedAt" text, credit text)
         ON CONFLICT (source_id, dedupe_key) DO UPDATE
           SET last_seen_at = NOW(), last_run_id = EXCLUDED.last_run_id,
               updated_at = COALESCE(EXCLUDED.updated_at, n.updated_at)
         RETURNING (xmax = 0) AS inserted`,
        [claim.sourceId, runId, JSON.stringify(entries)],
      );
      entriesNew = inserted.rows.filter((r: { inserted: boolean }) => r.inserted).length;
      await client.query(`UPDATE source_fetch_runs SET entries_new = $2 WHERE id = $1::uuid`, [
        runId,
        entriesNew,
      ]);
    }
    const failed = report.outcome === 'failed';
    const succeeded = report.outcome === 'ok' || report.outcome === 'not_modified';
    const failures = failed ? source.failure_count + 1 : succeeded ? 0 : source.failure_count;
    const next = nextFetchAfter(
      new Date(),
      source.fetch_interval_minutes,
      report.outcome,
      failures,
      report.retryAfterSeconds,
    );
    await client.query(
      `UPDATE news_sources
       SET next_fetch_at = $3,
           failure_count = LEAST($4::integer, 1000),
           last_error_code = $5,
           last_success_at = CASE WHEN $6::boolean THEN NOW() ELSE last_success_at END,
           etag = CASE WHEN $7::boolean THEN $8 ELSE etag END,
           last_modified = CASE WHEN $7::boolean THEN $9 ELSE last_modified END,
           lease_token = NULL, lease_expires_at = NULL
       WHERE id = $1::uuid AND lease_token = $2::uuid`,
      [
        claim.sourceId,
        claim.leaseToken,
        next,
        failures,
        succeeded ? null : code(report.errorCode),
        succeeded,
        report.outcome === 'ok',
        clip(report.etag, 512),
        clip(report.lastModified, 128),
      ],
    );
    await client.query('COMMIT');
    return {
      recorded: true,
      runId,
      entriesTotal: entries.length,
      entriesNew,
      nextFetchAt: next.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type FetchRunDto = {
  id: string;
  startedAt: string;
  durationMs: number;
  outcome: FetchOutcome;
  errorCode: string | null;
  httpStatus: number | null;
  feedFormat: string | null;
  entriesTotal: number;
  entriesNew: number;
  worker: string;
};

/** Latest fetch runs of a source, newest first. */
export async function listFetchRuns(
  { pool }: ReturnTypeOfOpenDatabase,
  sourceId: string,
  limit = 20,
): Promise<FetchRunDto[]> {
  const result = await pool.query<{
    id: string;
    started_at: Date;
    duration_ms: number;
    outcome: FetchOutcome;
    error_code: string | null;
    http_status: number | null;
    feed_format: string | null;
    entries_total: number;
    entries_new: number;
    worker: string;
  }>(
    `SELECT id, started_at, duration_ms, outcome, error_code, http_status, feed_format,
            entries_total, entries_new, worker
     FROM source_fetch_runs WHERE source_id = $1::uuid
     ORDER BY started_at DESC, id DESC LIMIT $2::integer`,
    [sourceId, Math.min(Math.max(limit, 1), 100)],
  );
  return result.rows.map((r) => ({
    id: r.id,
    startedAt: r.started_at.toISOString(),
    durationMs: r.duration_ms,
    outcome: r.outcome,
    errorCode: r.error_code,
    httpStatus: r.http_status,
    feedFormat: r.feed_format,
    entriesTotal: r.entries_total,
    entriesNew: r.entries_new,
    worker: r.worker,
  }));
}

/** Number of stored entries per source (for checks and monitoring). */
export async function countSourceEntries(
  { pool }: ReturnTypeOfOpenDatabase,
  sourceId: string,
): Promise<number> {
  const result = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM source_entries WHERE source_id = $1::uuid`,
    [sourceId],
  );
  return Number(result.rows[0]?.n ?? 0);
}

export type SourceHealthRow = {
  id: string;
  name: string;
  kind: 'rss' | 'api';
  active: boolean;
  fetchIntervalMinutes: number;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  nextFetchAt: string | null;
  failureCount: number;
  lastErrorCode: string | null;
  entries: number;
  runs: FetchRunDto[];
};

/**
 * Roadmap 084: every live source with its scheduling state, entry count and latest runs
 * (newest first). Names and codes only: no addresses of runs, no keys, no feed content.
 */
export async function sourceHealth(
  { pool }: ReturnTypeOfOpenDatabase,
  runsPerSource = 5,
): Promise<SourceHealthRow[]> {
  const limit = Math.min(Math.max(runsPerSource, 1), 20);
  const sources = await pool.query<{
    id: string;
    name: string;
    kind: 'rss' | 'api';
    active: boolean;
    fetch_interval_minutes: number;
    last_success_at: Date | null;
    last_attempt_at: Date | null;
    next_fetch_at: Date | null;
    failure_count: number;
    last_error_code: string | null;
    entries: string;
  }>(
    `SELECT s.id, s.name, s.kind, s.active, s.fetch_interval_minutes, s.last_success_at,
            s.last_attempt_at, s.next_fetch_at, s.failure_count, s.last_error_code,
            (SELECT count(*) FROM source_entries e WHERE e.source_id = s.id)::text AS entries
     FROM news_sources s WHERE s.deleted_at IS NULL
     ORDER BY s.active DESC, s.failure_count DESC, lower(s.name) ASC`,
  );
  const runs = await pool.query<{
    source_id: string;
    id: string;
    started_at: Date;
    duration_ms: number;
    outcome: FetchOutcome;
    error_code: string | null;
    http_status: number | null;
    feed_format: string | null;
    entries_total: number;
    entries_new: number;
    worker: string;
  }>(
    `SELECT r.* FROM news_sources s
     CROSS JOIN LATERAL (
       SELECT source_id, id, started_at, duration_ms, outcome, error_code, http_status,
              feed_format, entries_total, entries_new, worker
       FROM source_fetch_runs WHERE source_id = s.id
       ORDER BY started_at DESC, id DESC LIMIT $1::integer
     ) r
     WHERE s.deleted_at IS NULL`,
    [limit],
  );
  const bySource = new Map<string, FetchRunDto[]>();
  for (const r of runs.rows) {
    const list = bySource.get(r.source_id) ?? [];
    list.push({
      id: r.id,
      startedAt: r.started_at.toISOString(),
      durationMs: r.duration_ms,
      outcome: r.outcome,
      errorCode: r.error_code,
      httpStatus: r.http_status,
      feedFormat: r.feed_format,
      entriesTotal: r.entries_total,
      entriesNew: r.entries_new,
      worker: r.worker,
    });
    bySource.set(r.source_id, list);
  }
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return sources.rows.map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    active: s.active,
    fetchIntervalMinutes: s.fetch_interval_minutes,
    lastSuccessAt: iso(s.last_success_at),
    lastAttemptAt: iso(s.last_attempt_at),
    nextFetchAt: iso(s.next_fetch_at),
    failureCount: s.failure_count,
    lastErrorCode: s.last_error_code,
    entries: Number(s.entries),
    runs: (bySource.get(s.id) ?? []).sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  }));
}
