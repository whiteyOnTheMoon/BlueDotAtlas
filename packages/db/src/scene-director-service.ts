import { createHash } from 'node:crypto';
import {
  directScenes,
  type DirectorInput,
  type ScenePlan,
} from '@bluedotatlas/core/scene-director';
import { currentScriptApproval } from '@bluedotatlas/core/script-approval';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import { getMediaCoverage } from './media-coverage-service.js';
import { ProjectMediaLocked } from './project-media-service.js';
import { listProjectMediaRights } from './project-rights-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { SceneSearchNotReady } from './scene-media-service.js';
import { listScriptApprovals } from './script-approval-service.js';
import { getScriptVersion } from './script-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 135 (DEC-166): SceneDirectorJob. Builds the scene plan from the approved script, the
 * approved narration timing (passed in: it is measured from the take's audio in the web
 * layer), the media selection of that script (110), project rights (106) and documented
 * coverage fallbacks (109), and stores it as the next append-only version.
 */
export class ScenePlanStale extends Error {
  constructor() {
    super('The approved script or narration changed while the plan was built; build it again');
    this.name = 'ScenePlanStale';
  }
}

const planHash = (plan: ScenePlan) =>
  createHash('sha256').update(canonicalJson(plan)).digest('hex');

async function approvedScript(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const latest = await getScriptVersion(conn, projectId);
  if (!latest) throw new SceneSearchNotReady('The project has no script yet');
  const approval = currentScriptApproval(latest, await listScriptApprovals(conn, projectId));
  if (!approval.approved)
    throw new SceneSearchNotReady('Approve the latest script version first (step 5)');
  return latest;
}

/** The plan as it would be built now (nothing is stored). */
export async function buildScenePlan(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  narration: DirectorInput['narration'],
) {
  const latest = await approvedScript(conn, projectId);
  const segments: DirectorInput['segments'] = latest.document.sections.flatMap((s) =>
    s.segments.map((g) => ({
      segmentId: g.id,
      sectionId: s.id,
      section: s.key,
      text: g.text,
      claimIds: g.sourceRefs.map((r) => r.claimId),
      visualIntent: g.visualIntent
        ? { kind: g.visualIntent.kind, subject: g.visualIntent.subject }
        : null,
      animationIntent: g.animationIntent ? { kind: g.animationIntent.kind } : null,
    })),
  );
  const sel = await conn.pool.query<{
    selection: Record<string, { assigned: string[]; confirmed: boolean }>;
  }>(
    `SELECT selection FROM media_selection_versions WHERE project_id = $1::uuid
     AND script_version = $2 AND script_hash = $3 ORDER BY version DESC LIMIT 1`,
    [projectId, latest.version, latest.contentHash],
  );
  const rights = await listProjectMediaRights(conn, projectId);
  const coverage = await getMediaCoverage(conn, projectId);
  const fallbacks: Record<string, string> = {};
  for (const scene of coverage.report?.scenes ?? [])
    if (scene.status === 'fallback' && scene.fallback)
      fallbacks[scene.segmentId] = scene.fallback.kind;
  return directScenes({
    script: { version: latest.version, hash: latest.contentHash },
    segments,
    narration,
    selection: sel.rows[0]?.selection ?? {},
    assets: rights.items.map((i) => ({
      id: i.asset.id,
      kind: i.asset.kind,
      rights: i.effective.status,
    })),
    fallbacks,
  });
}

type Row = {
  version: number;
  script_version: number;
  take_id: string | null;
  plan: ScenePlan;
  plan_hash: string;
  ready: boolean;
  created_at: Date;
};

const dto = (r: Row) => ({
  version: r.version,
  scriptVersion: r.script_version,
  takeId: r.take_id,
  planHash: r.plan_hash,
  ready: r.ready,
  createdAt: new Date(r.created_at).toISOString(),
  plan: r.plan,
});

export async function getSavedScenePlans(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const p = await conn.pool.query<{ status: string }>(
    'SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!p.rows[0]) throw new ProjectNotFound(projectId);
  const rows = await conn.pool.query<Row>(
    `SELECT version, script_version, take_id, plan, plan_hash, ready, created_at FROM scene_plans
     WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 20`,
    [projectId],
  );
  return {
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.rows[0].status),
    latest: rows.rows[0] ? dto(rows.rows[0]) : null,
    versions: rows.rows.map((r) => ({
      version: r.version,
      scriptVersion: r.script_version,
      ready: r.ready,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  };
}

/** Stores the plan as the next version; an unchanged plan creates no version. */
export async function recordScenePlan(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  plan: ScenePlan,
) {
  const hash = planHash(plan);
  const client = await conn.pool.connect();
  let created = false;
  try {
    await client.query('BEGIN');
    const p = await client.query<{ status: string }>(
      'SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE',
      [projectId],
    );
    if (!p.rows[0]) throw new ProjectNotFound(projectId);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(p.rows[0].status))
      throw new ProjectMediaLocked();
    const script = await client.query<{ version: number; content_hash: string }>(
      `SELECT version, content_hash FROM script_versions WHERE project_id = $1::uuid
       ORDER BY version DESC LIMIT 1`,
      [projectId],
    );
    const s = script.rows[0];
    if (!s || Number(s.version) !== plan.scriptVersion || s.content_hash !== plan.scriptHash)
      throw new ScenePlanStale();
    const last = await client.query<{ version: number; plan_hash: string }>(
      'SELECT version, plan_hash FROM scene_plans WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1',
      [projectId],
    );
    if (last.rows[0]?.plan_hash !== hash) {
      const version = (last.rows[0] ? Number(last.rows[0].version) : 0) + 1;
      await client.query(
        `INSERT INTO scene_plans (project_id, version, script_version, script_hash, take_id,
           timing_hash, plan, plan_hash, ready)
         VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6, $7::jsonb, $8, $9)`,
        [
          projectId,
          version,
          plan.scriptVersion,
          plan.scriptHash,
          plan.takeId,
          plan.timingHash,
          JSON.stringify(plan),
          hash,
          plan.ready,
        ],
      );
      await client.query(
        `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
         VALUES ($1::uuid, 'project', $1::uuid, 'project.scene_plan', $2::jsonb)`,
        [
          projectId,
          JSON.stringify({ version, ready: plan.ready, gaps: plan.summary.gaps, planHash: hash }),
        ],
      );
      created = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { created, planHash: hash, ...(await getSavedScenePlans(conn, projectId)) };
}
