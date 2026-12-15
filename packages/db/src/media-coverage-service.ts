import {
  mediaCoverage,
  type CoverageFallback,
  type CoverageFallbackInput,
} from '@bluedotatlas/core/media-coverage';
import { scenePlan } from '@bluedotatlas/core/scene-media-search';
import { ProjectMediaLocked } from './project-media-service.js';
import { listProjectMediaRights } from './project-rights-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { SceneSearchNotReady, sceneSearchSource } from './scene-media-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 109 (DEC-159): the MediaCoverage report of the approved script, computed on demand
 * from the 108 scene plan, the project media with their rights (104/106) and the documented
 * fallbacks. Fallback notes are append-only and audited.
 */
export class CoverageSceneUnknown extends Error {
  constructor() {
    super('The scene is not part of the approved script, or it is built by the renderer');
    this.name = 'CoverageSceneUnknown';
  }
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };
type FallbackRow = {
  segment_id: string;
  subject: string;
  kind: CoverageFallback['kind'];
  reason: string;
  revision: number;
  created_at: Date | string;
};

async function projectStatus(db: Queryable, id: string, lock = false) {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0].status;
}

async function latestFallbacks(db: Queryable, projectId: string): Promise<CoverageFallback[]> {
  const rows = await db.query<FallbackRow>(
    `SELECT DISTINCT ON (segment_id) segment_id, subject, kind, reason, revision, created_at
     FROM media_coverage_fallbacks WHERE project_id = $1::uuid
     ORDER BY segment_id, revision DESC`,
    [projectId],
  );
  return rows.rows.map((r) => ({
    segmentId: r.segment_id,
    subject: r.subject,
    kind: r.kind,
    reason: r.reason,
    revision: r.revision,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/** Scene plan of the approved script and the project media with rights (also used by 110). */
export async function sceneMediaInputs(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const source = await sceneSearchSource(conn, projectId);
  const plan = scenePlan(source);
  const rights = await listProjectMediaRights(conn, projectId);
  const assets = rights.items.map((i) => ({
    id: i.asset.id,
    kind: i.asset.kind,
    title: i.asset.title,
    width: i.asset.width,
    height: i.asset.height,
    durationMs: i.asset.durationMs,
    fileSha256: i.asset.fileSha256,
    rights: i.effective.status,
  }));
  return { source, plan, assets };
}

async function build(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const { source, plan, assets } = await sceneMediaInputs(conn, projectId);
  const report = mediaCoverage({
    plan,
    segments: source.segments,
    assets,
    fallbacks: await latestFallbacks(conn.pool, projectId),
  });
  return { source, plan, report };
}

/** The report, or why there is none yet (no approved script). */
export async function getMediaCoverage(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const status = await projectStatus(conn.pool, projectId);
  const locked = (TOPIC_LOCKED_STATUSES as readonly string[]).includes(status);
  try {
    const { report } = await build(conn, projectId);
    return { projectId, locked, available: true as const, notReady: null, report };
  } catch (error) {
    if (!(error instanceof SceneSearchNotReady)) throw error;
    return { projectId, locked, available: false as const, notReady: error.message, report: null };
  }
}

/** For the render checklist: scenes with a gap and no documented fallback (0 without script). */
export async function mediaCoverageGaps(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  try {
    return { gaps: (await build(conn, projectId)).report.summary.gaps };
  } catch (error) {
    if (error instanceof SceneSearchNotReady) return { gaps: 0 };
    throw error;
  }
}

/** Records the next fallback revision for a searchable scene of the approved script. */
export async function recordCoverageFallback(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: CoverageFallbackInput,
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const status = await projectStatus(client, projectId, true);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(status))
      throw new ProjectMediaLocked();
    const { source, plan } = await build(conn, projectId);
    const need = plan.needs.find((n) => n.segmentId === input.segmentId);
    if (!need || need.skipped || !need.subject) throw new CoverageSceneUnknown();
    const next = await client.query<{ revision: number }>(
      `SELECT COALESCE(max(revision), 0)::integer + 1 AS revision FROM media_coverage_fallbacks
       WHERE project_id = $1::uuid AND segment_id = $2`,
      [projectId, input.segmentId],
    );
    const revision = next.rows[0]!.revision;
    await client.query(
      `INSERT INTO media_coverage_fallbacks (project_id, segment_id, revision, subject, kind,
         reason, script_version)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)`,
      [
        projectId,
        input.segmentId,
        revision,
        need.subject,
        input.kind,
        input.reason,
        source.scriptVersion,
      ],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.media_coverage_fallback', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({
          segmentId: input.segmentId,
          revision,
          kind: input.kind,
          scriptVersion: source.scriptVersion,
          gap: need.gap,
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
  return getMediaCoverage(conn, projectId);
}

/** All fallback revisions of one scene, newest first. */
export async function coverageFallbackHistory(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  segmentId: string,
) {
  await projectStatus(conn.pool, projectId);
  const rows = await conn.pool.query<FallbackRow>(
    `SELECT segment_id, subject, kind, reason, revision, created_at FROM media_coverage_fallbacks
     WHERE project_id = $1::uuid AND segment_id = $2 ORDER BY revision DESC`,
    [projectId, segmentId],
  );
  return rows.rows.map((r) => ({
    segmentId: r.segment_id,
    subject: r.subject,
    kind: r.kind,
    reason: r.reason,
    revision: r.revision,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}
