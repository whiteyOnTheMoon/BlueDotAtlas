import { CLUSTERING_VERSION, clusterNewsItems } from '@bluedotatlas/core/clustering';
import { sourceIndependence, type IndependenceReport } from '@bluedotatlas/core/independence';
import { scoreTopic, type Scorecard } from '@bluedotatlas/core/scorecard';
import {
  classifyTopic,
  placeLocation,
  TAXONOMY_VERSION,
  type TopicCategory,
  type TopicPlace,
} from '@bluedotatlas/core/taxonomy';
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
    const texts = new Map(rows.rows.map((r) => [r.id, r.title + '. ' + (r.summary ?? '')]));
    for (const c of clusters) {
      // Roadmap 088: categories and map reference from the members' titles and summaries.
      const taxonomy = classifyTopic({
        texts: c.members.map((m) => texts.get(m.id) ?? ''),
        eventType: c.eventType,
        places: c.places,
        firstPublishedAt: c.firstPublishedAt,
        lastPublishedAt: c.lastPublishedAt,
      });
      const point = taxonomy.location.point;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO topic_clusters (cluster_key, label, event_type, named_event, places,
           institutions, top_terms, kept_apart_from, first_published_at, last_published_at,
           item_count, algorithm_version, categories, primary_category, category_reasons,
           place_chain, latitude, longitude, point_source, bbox, taxonomy_version)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10,
           $11::integer, $12, $13::jsonb, $14, $15::jsonb, $16::jsonb, $17, $18, $19,
           $20::jsonb, $21)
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
          JSON.stringify(taxonomy.categories.map((x) => x.id)),
          taxonomy.primaryCategory,
          JSON.stringify(taxonomy.categories),
          JSON.stringify(taxonomy.location.placeChain),
          point?.lat ?? null,
          point?.lon ?? null,
          point?.source ?? null,
          taxonomy.location.bbox ? JSON.stringify(taxonomy.location.bbox) : null,
          TAXONOMY_VERSION,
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
  /** Roadmap 088: categories (primary first) and map reference. */
  taxonomy: {
    version: string | null;
    categories: { id: TopicCategory; score: number; reasons: string[] }[];
    primaryCategory: TopicCategory | null;
    places: TopicPlace[];
    placeChain: string[];
    point: { lat: number; lon: number; source: 'text' | 'place' } | null;
    bbox: [number, number, number, number] | null;
  };
  /** Roadmap 089: suitability for an 8–10 minute film (editorial aid, not a truth score). */
  scorecard: Scorecard;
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

export type TopicClusterQuery = {
  minItems?: number;
  limit?: number;
  offset?: number;
  /** Roadmap 088: only topics with this category (primary or secondary). */
  category?: TopicCategory;
  /** Roadmap 088: only topics at this place or inside it ("caribbean" finds Jamaica). */
  place?: string;
  /** Roadmap 089: `score` sorts by the scorecard (best first); default is newest first. */
  sort?: 'recent' | 'score';
};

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
  category_reasons: { id: TopicCategory; score: number; reasons: string[] }[];
  primary_category: TopicCategory | null;
  place_chain: string[];
  latitude: number | null;
  longitude: number | null;
  point_source: 'text' | 'place' | null;
  bbox: [number, number, number, number] | null;
  taxonomy_version: string | null;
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

/** Scorecards use the current hour, so list and detail read in the same hour agree. */
const scoringHour = () => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);

function dto(r: ClusterRow, now = scoringHour()): TopicClusterDto {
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
  const point =
    r.latitude !== null && r.longitude !== null && r.point_source
      ? { lat: r.latitude, lon: r.longitude, source: r.point_source }
      : null;
  const places = placeLocation(r.places).places;
  const scorecard = scoreTopic({
    eventType: r.event_type,
    namedEvent: r.named_event,
    categories: r.category_reasons.map((c) => c.id),
    institutions: r.institutions,
    hasMapPoint: point !== null,
    placeCount: places.length,
    itemCount: r.members.length,
    independentOrigins: independence.independentOrigins,
    primaryOrigins: independence.origins.filter((o) => o.originator !== null).length,
    firstPublishedAt: r.first_published_at?.toISOString() ?? null,
    lastPublishedAt: r.last_published_at?.toISOString() ?? null,
    texts: r.members.map((m) => m.title + '. ' + (m.summary ?? '')),
    now,
  });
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
    taxonomy: {
      version: r.taxonomy_version,
      categories: r.category_reasons,
      primaryCategory: r.primary_category,
      places,
      placeChain: r.place_chain,
      point,
      bbox: r.bbox,
    },
    scorecard,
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
  const byScore = query.sort === 'score';
  // Scores are computed on read, so score order reads up to 1000 candidates and pages here.
  const result = await pool.query<ClusterRow>(
    `${SELECT}
     WHERE jsonb_array_length(COALESCE(m.members, '[]'::jsonb)) >= $1::integer
       AND ($4::text IS NULL OR c.categories ? $4::text)
       AND ($5::text IS NULL OR c.place_chain ? $5::text)
     ORDER BY c.last_published_at DESC NULLS LAST, c.cluster_key
     LIMIT $2::integer OFFSET $3::integer`,
    [
      minItems,
      byScore ? 1000 : limit,
      byScore ? 0 : offset,
      query.category ?? null,
      query.place ?? null,
    ],
  );
  const now = scoringHour();
  const clusters = result.rows.map((r) => dto(r, now));
  if (!byScore) return clusters;
  return clusters
    .sort((a, b) => b.scorecard.overall - a.scorecard.overall || a.key.localeCompare(b.key))
    .slice(offset, offset + limit);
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

/** Roadmap 094: a cluster by its stable key (`c-<uuid>`), as projects store it. */
export async function getTopicClusterByKey(
  { pool }: ReturnTypeOfOpenDatabase,
  key: string,
): Promise<TopicClusterDto | null> {
  const result = await pool.query<ClusterRow>(
    `${SELECT} WHERE c.cluster_key = $1 AND jsonb_array_length(COALESCE(m.members, '[]'::jsonb)) > 0`,
    [key],
  );
  return result.rows[0] ? dto(result.rows[0]) : null;
}
