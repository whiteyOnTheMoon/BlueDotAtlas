import { hostname } from 'node:os';
import {
  claimDueSource,
  completeSourceFetch,
  type FetchRecord,
  type FetchReport,
  type openDatabase,
  type SourceClaim,
} from '@bluedotatlas/db';

type ReturnTypeOfOpenDatabase = ReturnType<typeof openDatabase>;
import { FeedError, fetchCustomFeed } from '@bluedotatlas/providers/rss';
import { builtInSourceFor, fetchBuiltInSource } from '@bluedotatlas/providers/sources';

/**
 * Roadmap 083: news ingestion worker.
 *
 * One tick claims due sources one at a time (lease per source), fetches each with the
 * matching adapter and records the run, new entries and the next due time. Limits:
 * - at most `maxSources` sources per tick and at most one fetch at a time per worker;
 * - a source is fetched at most once per interval (≥ 15 min), failures back off up to 24 h;
 * - 429/503 honour Retry-After; no retries inside a tick.
 * Built-in sources stay on their vetted hosts; custom RSS uses the SSRF-safe fetch (081).
 * API sources have no ingestion adapter yet and are recorded as `skipped`.
 */
export type FetchedSource = Omit<FetchReport, 'worker' | 'startedAt' | 'durationMs'>;
export type SourceFetcher = (claim: SourceClaim) => Promise<FetchedSource>;

export const fetchClaimedSource: SourceFetcher = async (claim) => {
  if (claim.kind === 'api') return { outcome: 'skipped', errorCode: 'no_ingest_adapter' };
  const validators = { etag: claim.etag, lastModified: claim.lastModified };
  try {
    const builtIn = builtInSourceFor(claim.baseUrl);
    if (builtIn) {
      const r = await fetchBuiltInSource(builtIn, validators);
      if (r.status === 'not_modified') return { outcome: 'not_modified', httpStatus: 304 };
      return {
        outcome: 'ok',
        httpStatus: 200,
        feedFormat: r.format,
        etag: r.etag,
        lastModified: r.lastModified,
        entries: r.items.map((item) => ({
          dedupeKey: item.dedupeKey,
          url: item.url,
          title: item.title,
          summary: item.summary,
          author: item.author,
          publishedAt: item.publishedAt,
          guid: item.guid,
          updatedAt: item.updatedAt,
          language: item.language,
          credit: item.credit,
        })),
      };
    }
    const r = await fetchCustomFeed(claim.baseUrl, validators);
    if (r.status === 'not_modified') return { outcome: 'not_modified', httpStatus: 304 };
    return {
      outcome: 'ok',
      httpStatus: 200,
      feedFormat: r.feed.format,
      etag: r.etag,
      lastModified: r.lastModified,
      entries: r.feed.entries.map((e) => ({
        dedupeKey: e.dedupeKey,
        url: e.url,
        title: e.title,
        summary: e.summary,
        author: e.author,
        publishedAt: e.publishedAt,
        guid: e.guid,
        updatedAt: e.updatedAt,
        language: e.language,
        credit: null,
      })),
    };
  } catch (error) {
    if (error instanceof FeedError) {
      return {
        outcome: 'failed',
        errorCode: error.code,
        httpStatus: error.detail.status ?? null,
        ...(error.detail.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.detail.retryAfterSeconds }
          : {}),
      };
    }
    return { outcome: 'failed', errorCode: 'internal_error' };
  }
};

export type TickOptions = {
  worker?: string;
  maxSources?: number;
  leaseMs?: number;
  fetchSource?: SourceFetcher;
  signal?: AbortSignal;
};

export type TickResult = { sourceId: string; name: string; outcome: string } & FetchRecord;

export function defaultWorkerName() {
  return ('ingest-' + hostname() + '-' + process.pid)
    .replace(/[^A-Za-z0-9._:-]/g, '-')
    .slice(0, 64);
}

/** One scheduling tick. Returns what was handled; never throws for a single source. */
export async function runIngestionTick(
  conn: ReturnTypeOfOpenDatabase,
  options: TickOptions = {},
): Promise<TickResult[]> {
  const worker = options.worker ?? defaultWorkerName();
  const maxSources = Math.min(Math.max(options.maxSources ?? 10, 1), 100);
  const fetchSource = options.fetchSource ?? fetchClaimedSource;
  const results: TickResult[] = [];
  while (results.length < maxSources && !options.signal?.aborted) {
    const claim = await claimDueSource(conn, options.leaseMs ?? 120_000);
    if (!claim) break;
    const startedAt = new Date();
    let fetched: FetchedSource;
    try {
      fetched = await fetchSource(claim);
    } catch {
      fetched = { outcome: 'failed', errorCode: 'internal_error' };
    }
    const record = await completeSourceFetch(conn, claim, {
      ...fetched,
      worker,
      startedAt,
      durationMs: Date.now() - startedAt.getTime(),
    });
    results.push({
      sourceId: claim.sourceId,
      name: claim.name,
      outcome: fetched.outcome,
      ...record,
    });
  }
  return results;
}
