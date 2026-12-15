import { createHash } from 'node:crypto';
import type { MediaKind } from '@bluedotatlas/core/media-assets';
import type { InitialSearchPlan, RankReason } from '@bluedotatlas/core/media-initial-search';
import type { PlanBrief } from '@bluedotatlas/core/media-initial-search';
import { findLibraryAssets } from './media-asset-service.js';
import { ProjectMediaLocked } from './project-media-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { NoProjectTopic } from './topic-snapshot-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 107 (DEC-157): stores and reads the versioned first media search of a project. The
 * plan comes from the latest topic snapshot; the web route runs it against the providers and
 * records plan, provider outcomes and ranked suggestions here as the next version.
 */
export class MediaSearchStale extends Error {
  constructor() {
    super('The topic snapshot changed; plan the search again');
    this.name = 'MediaSearchStale';
  }
}

/** The candidate fields kept with a suggestion (a provider MediaCandidate fits). */
export type SearchCandidate = {
  provider: string;
  providerAssetId: string;
  kind: MediaKind;
  title: string;
  description: string | null;
  creator: string | null;
  originUrl: string;
  publishedAt: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  preview: { url: string; videoUrl?: string | null } | null;
  tags: string[];
};

export type SearchSuggestionInput = {
  candidate: SearchCandidate;
  score: number;
  reasons: RankReason[];
  queryIds: string[];
};

type RunRow = {
  id: string;
  version: number;
  topic_key: string;
  snapshot_version: number;
  plan: InitialSearchPlan;
  outcomes: unknown[];
  result_count: number;
  created_at: Date;
};

const cut = (s: string | null, n: number) => (s === null ? null : s.slice(0, n));

/** Only https preview links are kept (the gallery loads them in the admin's browser). */
const https = (u: string | null | undefined) =>
  typeof u === 'string' && /^https:\/\/[^\s]{1,2040}$/.test(u) ? u : null;

export function storedCandidate(c: SearchCandidate) {
  return {
    title: c.title.slice(0, 300),
    description: cut(c.description, 1000),
    creator: cut(c.creator, 300),
    originUrl:
      https(c.originUrl) ?? (/^http:\/\//.test(c.originUrl) ? c.originUrl.slice(0, 2048) : null),
    publishedAt: c.publishedAt,
    width: c.width,
    height: c.height,
    durationMs: c.durationMs,
    previewUrl: https(c.preview?.url),
    previewVideoUrl: https(c.preview?.videoUrl ?? null),
    tags: c.tags.slice(0, 20).map((t) => t.slice(0, 60)),
  };
}

async function project(
  conn: { query: ReturnTypeOfOpenDatabase['pool']['query'] },
  id: string,
  lock = false,
) {
  const result = await conn.query<{ status: string; topic_key: string | null }>(
    `SELECT status, topic_key FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0];
}

async function latestSnapshot(
  conn: { query: ReturnTypeOfOpenDatabase['pool']['query'] },
  projectId: string,
  topicKey: string,
) {
  const result = await conn.query<{ version: number; brief: PlanBrief }>(
    `SELECT version, content->'brief' AS brief FROM topic_snapshots
     WHERE project_id = $1::uuid AND topic_key = $2 ORDER BY version DESC LIMIT 1`,
    [projectId, topicKey],
  );
  return result.rows[0] ?? null;
}

/** What the plan is made from: the project's latest snapshot of its selected topic. */
export async function initialSearchSource(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const p = await project(conn.pool, projectId);
  if (!p.topic_key) throw new NoProjectTopic();
  const snap = await latestSnapshot(conn.pool, projectId, p.topic_key);
  if (!snap) throw new NoProjectTopic();
  return {
    topicKey: p.topic_key,
    snapshotVersion: snap.version,
    brief: snap.brief,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status),
  };
}

/** Records a finished search as the next version (all or nothing). */
export async function recordMediaSearchRun(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: { plan: InitialSearchPlan; outcomes: unknown[]; suggestions: SearchSuggestionInput[] },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const p = await project(client, projectId, true);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status))
      throw new ProjectMediaLocked();
    if (!p.topic_key) throw new NoProjectTopic();
    const snap = await latestSnapshot(client, projectId, p.topic_key);
    if (!snap || snap.version !== input.plan.snapshotVersion || input.plan.topicKey !== p.topic_key)
      throw new MediaSearchStale();
    const next = await client.query<{ version: number }>(
      `SELECT COALESCE(max(version), 0)::integer + 1 AS version FROM media_search_runs
       WHERE project_id = $1::uuid`,
      [projectId],
    );
    const version = next.rows[0]!.version;
    const planJson = JSON.stringify(input.plan);
    const suggestions = input.suggestions.slice(0, 40);
    const run = await client.query<{ id: string }>(
      `INSERT INTO media_search_runs (project_id, version, topic_key, snapshot_version, plan,
         plan_hash, outcomes, result_count)
       VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8) RETURNING id`,
      [
        projectId,
        version,
        p.topic_key,
        snap.version,
        planJson,
        createHash('sha256').update(planJson).digest('hex'),
        JSON.stringify(input.outcomes),
        suggestions.length,
      ],
    );
    const runId = run.rows[0]!.id;
    for (const [i, s] of suggestions.entries()) {
      await client.query(
        `INSERT INTO media_search_results (run_id, rank, provider, provider_asset_id, kind, title,
           score, reasons, query_ids, candidate)
         VALUES ($1::uuid, $2, $3, $4, $5::bda_media_kind, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb)`,
        [
          runId,
          i + 1,
          s.candidate.provider,
          s.candidate.providerAssetId.slice(0, 300),
          s.candidate.kind,
          s.candidate.title.slice(0, 300) || s.candidate.providerAssetId.slice(0, 300),
          Math.max(0, Math.min(100, Math.round(s.score))),
          JSON.stringify(s.reasons),
          JSON.stringify(s.queryIds),
          JSON.stringify(storedCandidate(s.candidate)),
        ],
      );
    }
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.media_search', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({
          version,
          snapshotVersion: snap.version,
          queries: input.plan.queries.map((q) => q.text),
          results: suggestions.length,
        }),
      ],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return getMediaSearch(conn, projectId);
}

/**
 * The latest (or a given) search version with its suggestions, each marked when the item is
 * already in the library; `stale` when the topic snapshot is newer than the plan.
 */
export async function getMediaSearch(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  version: number | null = null,
) {
  const p = await project(conn.pool, projectId);
  const snap = p.topic_key ? await latestSnapshot(conn.pool, projectId, p.topic_key) : null;
  const versions = await conn.pool.query<{
    version: number;
    snapshot_version: number;
    result_count: number;
    created_at: Date;
  }>(
    `SELECT version, snapshot_version, result_count, created_at FROM media_search_runs
     WHERE project_id = $1::uuid ORDER BY version DESC`,
    [projectId],
  );
  const runs = await conn.pool.query<RunRow>(
    `SELECT id, version, topic_key, snapshot_version, plan, outcomes, result_count, created_at
     FROM media_search_runs WHERE project_id = $1::uuid AND ($2::integer IS NULL OR version = $2)
     ORDER BY version DESC LIMIT 1`,
    [projectId, version],
  );
  const run = runs.rows[0] ?? null;
  let results: {
    rank: number;
    provider: string;
    providerAssetId: string;
    kind: MediaKind;
    title: string;
    score: number;
    reasons: RankReason[];
    queryIds: string[];
    candidate: ReturnType<typeof storedCandidate>;
    library: { id: string; rightsStatus: string } | null;
  }[] = [];
  if (run) {
    const rows = await conn.pool.query<{
      rank: number;
      provider: string;
      provider_asset_id: string;
      kind: MediaKind;
      title: string;
      score: number;
      reasons: RankReason[];
      query_ids: string[];
      candidate: ReturnType<typeof storedCandidate>;
    }>(
      `SELECT rank, provider, provider_asset_id, kind, title, score, reasons, query_ids, candidate
       FROM media_search_results WHERE run_id = $1::uuid ORDER BY rank`,
      [run.id],
    );
    const library = await findLibraryAssets(
      conn,
      rows.rows.map((r) => ({ provider: r.provider, providerAssetId: r.provider_asset_id })),
    );
    results = rows.rows.map((r) => ({
      rank: r.rank,
      provider: r.provider,
      providerAssetId: r.provider_asset_id,
      kind: r.kind,
      title: r.title,
      score: r.score,
      reasons: r.reasons,
      queryIds: r.query_ids,
      candidate: r.candidate,
      library: library.get(r.provider + '\u0000' + r.provider_asset_id) ?? null,
    }));
  }
  return {
    projectId,
    topicKey: p.topic_key,
    snapshotVersion: snap?.version ?? null,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status),
    run: run
      ? {
          version: run.version,
          topicKey: run.topic_key,
          snapshotVersion: run.snapshot_version,
          plan: run.plan,
          outcomes: run.outcomes,
          resultCount: run.result_count,
          createdAt: new Date(run.created_at).toISOString(),
        }
      : null,
    stale:
      !!run && (run.topic_key !== p.topic_key || run.snapshot_version !== (snap?.version ?? null)),
    results,
    versions: versions.rows.map((v) => ({
      version: v.version,
      snapshotVersion: v.snapshot_version,
      resultCount: v.result_count,
      createdAt: new Date(v.created_at).toISOString(),
    })),
  };
}
