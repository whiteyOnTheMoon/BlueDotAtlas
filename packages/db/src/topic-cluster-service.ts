import { CLUSTERING_VERSION, clusterNewsItems } from '@bluedotatlas/core/clustering';
import { sourceIndependence, type IndependenceReport } from '@bluedotatlas/core/independence';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 086: build and read topic clusters. Clusters are derived data: a rebuild replaces
 * them for the recent window in one transaction (serialised by an advisory lock), so readers
 * never see a half-built state.
 */
export type RebuildOptions = {
  /** Items first published or first seen within this many days are clustered. */
  sinceDays?: number;
  windowDays?: number;
  threshold?: number;
  maxItems?: number;
};

export type RebuildResult = {
  items: number;
  clusters: number;
  multiItemClusters: number;
  algorithmVersion: string;
};

const LOCK = 860_086;

export async function rebuildTopicClusters(
  { pool }: ReturnTypeOfOpenDatabase,
  options: RebuildOptions = {},
): Promise<RebuildResult> {
  const sinceDays = Math.min(Math.max(options.sinceDays ?? 30, 1), 365);
  const maxItems = Math.min(Math.max(options.maxItems ?? 2000, 1), 5000);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const rows = await client.query<{
      id: string;
      title: string;
      summary: string | null;
      published_at: Date | null;
      source_id: string;
      credit: string | null;
    }>(
      `SELECT n.id, n.title, n.summary, n.published_at, n.source_id, n.credit
       FROM source_entries n JOIN news_sources s ON s.id = n.source_id
       WHERE s.deleted_at IS NULL
         AND COALESCE(n.published_at, n.first_seen_at) >= NOW() - make_interval(days => $1::integer)
       ORDER BY COALESCE(n.published_at, n.first_seen_at) DESC, n.id
       LIMIT $2::integer`,
      [sinceDays, maxItems],
    );
    const clusters = clusterNewsItems(
      rows.rows.map((r) => ({
        id: r.id,
        title: r.title,
        summary: r.summary,
        publishedAt: r.published_at?.toISOString() ?? null,
        sourceId: r.source_id,
        credit: r.credit,
      })),
      { windowDays: options.windowDays, threshold: options.threshold },
    );
    await client.query('DELETE FROM topic_clusters');
    for (const c of clusters) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO topic_clusters (cluster_key, label, event_type, named_event, places,
           institutions, top_terms, kept_apart_from, first_published_at, last_published_at,
           item_count, algorithm_version)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10,
           $11::integer, $12)
         RETURNING id`,
        [
          c.key,
          c.label.slice(0, 200),
          c.eventType,
          c.namedEvent,
          JSON.stringify(c.places),
          JSON.stringify(c.institutions),
          JSON.stringify(c.topTerms),
          JSON.stringify(c.keptApartFrom),
          c.firstPublishedAt,
          c.lastPublishedAt,
          c.members.length,
          CLUSTERING_VERSION,
        ],
      );
      await client.query(
        `INSERT INTO topic_cluster_members (cluster_id, entry_id, score_milli, linked_to, reasons)
         SELECT $1::uuid, m.id, m.score, m.linked_to, m.reasons
         FROM jsonb_to_recordset($2::jsonb) AS m(id uuid, score integer, linked_to uuid, reasons jsonb)`,
        [
          inserted.rows[0]!.id,
          JSON.stringify(
            c.members.map((m) => ({
              id: m.id,
              score: Math.round(m.score * 1000),
              linked_to: m.linkedTo,
              reasons: m.reasons,
            })),
          ),
        ],
      );
    }
    await client.query('COMMIT');
    return {
      items: rows.rows.length,
      clusters: clusters.length,
      multiItemClusters: clusters.filter((c) => c.members.length > 1).length,
      algorithmVersion: CLUSTERING_VERSION,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type TopicClusterDto = {
  id: string;
  key: string;
  label: string;
  eventType: string | null;
  namedEvent: string | null;
  places: string[];
  institutions: string[];
  topTerms: string[];
  keptApartFrom: { key: string; reason: string }[];
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  itemCount: number;
  sourceCount: number;
  /** Roadmap 087: reposts and same-publisher updates count once. */
  independentOrigins: number;
  independence: IndependenceReport;
  algorithmVersion: string;
  builtAt: string;
  members: {
    newsItemId: string;
    title: string;
    originalUrl: string;
    sourceId: string;
    sourceName: string;
    publishedAt: string | null;
    score: number;
    linkedTo: string | null;
    reasons: string[];
  }[];
};

export type TopicClusterQuery = { minItems?: number; limit?: number; offset?: number };

type ClusterRow = {
  id: string;
  cluster_key: string;
  label: string;
  event_type: string | null;
  named_event: string | null;
  places: string[];
  institutions: string[];
  top_terms: string[];
  kept_apart_from: { key: string; reason: string }[];
  first_published_at: Date | null;
  last_published_at: Date | null;
  item_count: number;
  algorithm_version: string;
  built_at: Date;
  members: {
    newsItemId: string;
    title: string;
    summary: string | null;
    credit: string | null;
    originalUrl: string;
    sourceId: string;
    sourceName: string;
    publishedAt: string | null;
    score: number;
    linkedTo: string | null;
    reasons: string[];
  }[];
};

const SELECT = `
  SELECT c.*, COALESCE(m.members, '[]'::jsonb) AS members
  FROM topic_clusters c
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'newsItemId', n.id, 'title', n.title, 'summary', n.summary, 'credit', n.credit,
      'originalUrl', n.url, 'sourceId', s.id,
      'sourceName', s.name,
      'publishedAt', to_char(n.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'score', tm.score_milli / 1000.0, 'linkedTo', tm.linked_to, 'reasons', tm.reasons)
      ORDER BY n.published_at NULLS LAST, n.id) AS members
    FROM topic_cluster_members tm
    JOIN source_entries n ON n.id = tm.entry_id
    JOIN news_sources s ON s.id = n.source_id AND s.deleted_at IS NULL
    WHERE tm.cluster_id = c.id
  ) m ON TRUE`;

function dto(r: ClusterRow): TopicClusterDto {
  const independence = sourceIndependence(
    r.members.map((m) => ({
      id: m.newsItemId,
      title: m.title,
      summary: m.summary,
      url: m.originalUrl,
      sourceId: m.sourceId,
      sourceName: m.sourceName,
      credit: m.credit,
      publishedAt: m.publishedAt,
    })),
  );
  return {
    id: r.id,
    key: r.cluster_key,
    label: r.label,
    eventType: r.event_type,
    namedEvent: r.named_event,
    places: r.places,
    institutions: r.institutions,
    topTerms: r.top_terms,
    keptApartFrom: r.kept_apart_from,
    firstPublishedAt: r.first_published_at?.toISOString() ?? null,
    lastPublishedAt: r.last_published_at?.toISOString() ?? null,
    itemCount: r.members.length,
    sourceCount: new Set(r.members.map((m) => m.sourceId)).size,
    independentOrigins: independence.independentOrigins,
    independence,
    algorithmVersion: r.algorithm_version,
    builtAt: r.built_at.toISOString(),
    members: r.members.map((m) => ({
      newsItemId: m.newsItemId,
      title: m.title,
      originalUrl: m.originalUrl,
      sourceId: m.sourceId,
      sourceName: m.sourceName,
      publishedAt: m.publishedAt,
      score: Number(m.score),
      linkedTo: m.linkedTo,
      reasons: m.reasons,
    })),
  };
}

/** Newest events first; members of deleted sources are left out (and empty clusters). */
export async function listTopicClusters(
  { pool }: ReturnTypeOfOpenDatabase,
  query: TopicClusterQuery = {},
): Promise<TopicClusterDto[]> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.min(Math.max(query.offset ?? 0, 0), 10_000);
  const minItems = Math.min(Math.max(query.minItems ?? 1, 1), 100);
  const result = await pool.query<ClusterRow>(
    `${SELECT}
     WHERE jsonb_array_length(COALESCE(m.members, '[]'::jsonb)) >= $1::integer
     ORDER BY c.last_published_at DESC NULLS LAST, c.cluster_key
     LIMIT $2::integer OFFSET $3::integer`,
    [minItems, limit, offset],
  );
  return result.rows.map(dto);
}

export async function getTopicCluster(
  { pool }: ReturnTypeOfOpenDatabase,
  id: string,
): Promise<TopicClusterDto | null> {
  const result = await pool.query<ClusterRow>(
    `${SELECT} WHERE c.id = $1::uuid AND jsonb_array_length(COALESCE(m.members, '[]'::jsonb)) > 0`,
    [id],
  );
  return result.rows[0] ? dto(result.rows[0]) : null;
}
