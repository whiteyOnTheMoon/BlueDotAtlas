import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 085: the normalised news item (NewsItem). Stored in `source_entries`, one row per
 * (source, dedupe key). Every item carries its provenance: the source, the publisher's own
 * link and id, and the fetch run that first and last saw it. Only metadata and the feed's
 * short summary are stored (`contentAccess: metadata_only`); article pages are never copied.
 */
export type NewsItemDto = {
  id: string;
  title: string;
  summary: string | null;
  author: string | null;
  language: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  originalUrl: string;
  credit: string | null;
  contentAccess: 'metadata_only';
  provenance: {
    sourceId: string;
    sourceName: string;
    sourceKind: 'rss' | 'api';
    feedUrl: string;
    publisherId: string | null;
    dedupeKey: string;
    firstSeenAt: string;
    firstRunId: string | null;
    firstFetchedBy: string | null;
    lastSeenAt: string;
    lastRunId: string | null;
  };
};

type Row = {
  id: string;
  title: string;
  summary: string | null;
  author: string | null;
  language: string | null;
  published_at: Date | null;
  updated_at: Date | null;
  url: string;
  credit: string | null;
  content_access: 'metadata_only';
  source_id: string;
  source_name: string;
  source_kind: 'rss' | 'api';
  feed_url: string;
  guid: string | null;
  dedupe_key: string;
  first_seen_at: Date;
  first_run_id: string | null;
  first_worker: string | null;
  last_seen_at: Date;
  last_run_id: string | null;
};

const SELECT = `
  SELECT n.id, n.title, n.summary, n.author, n.language, n.published_at, n.updated_at, n.url,
         n.credit, n.content_access, n.source_id, s.name AS source_name, s.kind AS source_kind,
         s.base_url AS feed_url, n.guid, n.dedupe_key, n.first_seen_at, n.first_run_id,
         r.worker AS first_worker, n.last_seen_at, n.last_run_id
  FROM source_entries n
  JOIN news_sources s ON s.id = n.source_id
  LEFT JOIN source_fetch_runs r ON r.id = n.first_run_id`;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function dto(r: Row): NewsItemDto {
  return {
    id: r.id,
    title: r.title,
    summary: r.summary,
    author: r.author,
    language: r.language,
    publishedAt: iso(r.published_at),
    updatedAt: iso(r.updated_at),
    originalUrl: r.url,
    credit: r.credit,
    contentAccess: r.content_access,
    provenance: {
      sourceId: r.source_id,
      sourceName: r.source_name,
      sourceKind: r.source_kind,
      feedUrl: r.feed_url,
      publisherId: r.guid,
      dedupeKey: r.dedupe_key,
      firstSeenAt: r.first_seen_at.toISOString(),
      firstRunId: r.first_run_id,
      firstFetchedBy: r.first_worker,
      lastSeenAt: r.last_seen_at.toISOString(),
      lastRunId: r.last_run_id,
    },
  };
}

export type NewsItemQuery = { sourceId?: string; limit?: number; offset?: number };

/** Newest first (publication date, else first seen). Deleted sources are left out. */
export async function listNewsItems(
  { pool }: ReturnTypeOfOpenDatabase,
  query: NewsItemQuery = {},
): Promise<NewsItemDto[]> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.min(Math.max(query.offset ?? 0, 0), 10_000);
  const result = await pool.query<Row>(
    `${SELECT}
     WHERE s.deleted_at IS NULL AND ($1::uuid IS NULL OR n.source_id = $1::uuid)
     ORDER BY COALESCE(n.published_at, n.first_seen_at) DESC, n.id DESC
     LIMIT $2::integer OFFSET $3::integer`,
    [query.sourceId ?? null, limit, offset],
  );
  return result.rows.map(dto);
}

export async function getNewsItem(
  { pool }: ReturnTypeOfOpenDatabase,
  id: string,
): Promise<NewsItemDto | null> {
  const result = await pool.query<Row>(`${SELECT} WHERE n.id = $1::uuid AND s.deleted_at IS NULL`, [
    id,
  ]);
  return result.rows[0] ? dto(result.rows[0]) : null;
}
