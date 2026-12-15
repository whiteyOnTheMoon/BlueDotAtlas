import type { MediaKind } from '@bluedotatlas/core/media-assets';
import { initialSearchPlan, type RankReason } from '@bluedotatlas/core/media-initial-search';
import type { SceneNeed, ScenePlan, SceneSegment } from '@bluedotatlas/core/scene-media-search';
import { currentScriptApproval } from '@bluedotatlas/core/script-approval';
import { visualIntentsReport } from '@bluedotatlas/core/visual-intents';
import { findLibraryAssets } from './media-asset-service.js';
import {
  initialSearchSource,
  storedCandidate,
  type SearchSuggestionInput,
} from './media-search-service.js';
import { ProjectMediaLocked } from './project-media-service.js';
import { listProjectMediaRights } from './project-rights-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { listScriptApprovals } from './script-approval-service.js';
import { getScriptVersion } from './script-service.js';
import { NoProjectTopic } from './topic-snapshot-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 108 (DEC-158): the scene-specific media search. Only an approved script (120) can be
 * searched; each run is bound to its version and content hash. Coverage and queries come from
 * core's `scenePlan`; the web route runs the queries, core ranks the hits per scene and the
 * result is stored here as the next version.
 */
export class SceneSearchNotReady extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneSearchNotReady';
  }
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };

async function project(db: Queryable, id: string, lock = false) {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0];
}

/** The approved script, its scene rows, the project's approved media and the topic context. */
export async function sceneSearchSource(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const p = await project(conn.pool, projectId);
  const latest = await getScriptVersion(conn, projectId);
  if (!latest) throw new SceneSearchNotReady('The project has no script yet');
  const approval = currentScriptApproval(latest, await listScriptApprovals(conn, projectId));
  if (!approval.approved)
    throw new SceneSearchNotReady('Approve the latest script version first (step 5)');
  const segments: SceneSegment[] = visualIntentsReport(latest.document).segments.map((s) => ({
    sectionId: s.sectionId,
    section: s.section,
    segmentId: s.segmentId,
    expectedDurationSeconds: s.expectedDurationSeconds,
    visualIntent: s.visualIntent
      ? {
          kind: s.visualIntent.kind,
          subject: s.visualIntent.subject,
          tempo: s.visualIntent.tempo,
          variants: s.visualIntent.variants,
        }
      : null,
  }));
  const rights = await listProjectMediaRights(conn, projectId);
  const assets = rights.items.map((i) => ({
    id: i.asset.id,
    kind: i.asset.kind,
    title: i.asset.title,
    usable: i.effective.status === 'approved',
    provider: i.asset.provider,
    providerAssetId: i.asset.providerAssetId,
  }));
  let topic = null;
  try {
    const plan = initialSearchPlan(await initialSearchSource(conn, projectId));
    topic = { place: plan.place, event: plan.event, window: plan.window };
  } catch (error) {
    if (!(error instanceof NoProjectTopic)) throw error;
  }
  return {
    scriptVersion: latest.version,
    scriptHash: latest.contentHash,
    segments,
    assets,
    topic,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status),
  };
}

export type SceneProposalInput = SearchSuggestionInput & { segmentId: string };

/** Stores a finished scene search as the next version (all or nothing). */
export async function recordSceneMediaSearch(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: { plan: ScenePlan; outcomes: unknown[]; proposals: SceneProposalInput[] },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const p = await project(client, projectId, true);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status))
      throw new ProjectMediaLocked();
    const latest = await getScriptVersion(conn, projectId);
    const approval = latest
      ? currentScriptApproval(latest, await listScriptApprovals(conn, projectId))
      : null;
    if (
      !latest ||
      !approval?.approved ||
      latest.version !== input.plan.scriptVersion ||
      latest.contentHash !== input.plan.scriptHash
    )
      throw new SceneSearchNotReady('The approved script changed during the search; try again');
    const next = await client.query<{ version: number }>(
      `SELECT COALESCE(max(version), 0)::integer + 1 AS version FROM scene_media_searches
       WHERE project_id = $1::uuid`,
      [projectId],
    );
    const version = next.rows[0]!.version;
    const proposals = input.proposals.slice(0, 400);
    const run = await client.query<{ id: string }>(
      `INSERT INTO scene_media_searches (project_id, version, script_version, script_hash, plan,
         outcomes, gap_scenes, proposal_count)
       VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8) RETURNING id`,
      [
        projectId,
        version,
        latest.version,
        latest.contentHash,
        JSON.stringify(input.plan),
        JSON.stringify(input.outcomes),
        input.plan.needs.filter((n) => n.gap > 0).length,
        proposals.length,
      ],
    );
    const searchId = run.rows[0]!.id;
    const ranks = new Map<string, number>();
    for (const s of proposals) {
      const rank = (ranks.get(s.segmentId) ?? 0) + 1;
      if (rank > 8) continue;
      ranks.set(s.segmentId, rank);
      await client.query(
        `INSERT INTO scene_media_proposals (search_id, segment_id, rank, provider,
           provider_asset_id, kind, title, score, reasons, query_ids, candidate)
         VALUES ($1::uuid, $2, $3, $4, $5, $6::bda_media_kind, $7, $8, $9::jsonb, $10::jsonb,
           $11::jsonb)`,
        [
          searchId,
          s.segmentId.slice(0, 80),
          rank,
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
       VALUES ($1::uuid, 'project', $1::uuid, 'project.scene_media_search', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({
          version,
          scriptVersion: latest.version,
          gapScenes: input.plan.needs.filter((n) => n.gap > 0).map((n) => n.segmentId),
          queries: input.plan.queries.map((q) => q.text),
          proposals: proposals.length,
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
  return getSceneMediaSearch(conn, projectId);
}

type ProposalRow = {
  segment_id: string;
  rank: number;
  provider: string;
  provider_asset_id: string;
  kind: MediaKind;
  title: string;
  score: number;
  reasons: RankReason[];
  query_ids: string[];
  candidate: ReturnType<typeof storedCandidate>;
};

/**
 * The latest (or a given) scene search: coverage per scene with its proposals (library items
 * marked); `stale` when the approved script changed since.
 */
export async function getSceneMediaSearch(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  version: number | null = null,
) {
  const p = await project(conn.pool, projectId);
  const latest = await getScriptVersion(conn, projectId);
  const approval = latest
    ? currentScriptApproval(latest, await listScriptApprovals(conn, projectId))
    : null;
  const runs = await conn.pool.query<{
    id: string;
    version: number;
    script_version: number;
    script_hash: string;
    plan: ScenePlan;
    outcomes: unknown[];
    created_at: Date;
  }>(
    `SELECT id, version, script_version, script_hash, plan, outcomes, created_at
     FROM scene_media_searches WHERE project_id = $1::uuid AND ($2::integer IS NULL OR version = $2)
     ORDER BY version DESC LIMIT 1`,
    [projectId, version],
  );
  const versions = await conn.pool.query<{ version: number; gap_scenes: number }>(
    `SELECT version, gap_scenes FROM scene_media_searches WHERE project_id = $1::uuid
     ORDER BY version DESC`,
    [projectId],
  );
  const run = runs.rows[0] ?? null;
  let scenes: (SceneNeed & {
    proposals: {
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
    }[];
  })[] = [];
  if (run) {
    const rows = await conn.pool.query<ProposalRow>(
      `SELECT segment_id, rank, provider, provider_asset_id, kind, title, score, reasons,
         query_ids, candidate FROM scene_media_proposals WHERE search_id = $1::uuid
       ORDER BY segment_id, rank`,
      [run.id],
    );
    const library = await findLibraryAssets(
      conn,
      rows.rows.map((r) => ({ provider: r.provider, providerAssetId: r.provider_asset_id })),
    );
    scenes = run.plan.needs.map((n) => ({
      ...n,
      proposals: rows.rows
        .filter((r) => r.segment_id === n.segmentId)
        .map((r) => ({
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
        })),
    }));
  }
  return {
    projectId,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.status),
    script: latest ? { version: latest.version, approved: !!approval?.approved } : null,
    run: run
      ? {
          version: run.version,
          scriptVersion: run.script_version,
          queries: run.plan.queries,
          outcomes: run.outcomes,
          createdAt: new Date(run.created_at).toISOString(),
        }
      : null,
    stale:
      !!run &&
      (!latest ||
        !approval?.approved ||
        latest.version !== run.script_version ||
        latest.contentHash !== run.script_hash),
    scenes,
    versions: versions.rows.map((v) => ({ version: v.version, gapScenes: v.gap_scenes })),
  };
}
