import { assertProjectTransition, type ProjectStatus } from '@bluedotatlas/core';
import {
  evaluateTransition,
  lifecycleHealth,
  lifecycleMoves,
  PROJECT_LIFECYCLE_VERSION,
  projectStatusFor,
  STAGE_LABELS,
  type LifecycleFacts,
  type LifecycleReason,
  type LifecycleStage,
  type MoveKind,
  type RenderFact,
} from '@bluedotatlas/core/project-lifecycle';
import { mediaCoverageGaps } from './media-coverage-service.js';
import { ProjectNotFound } from './project-service.js';
import { projectMediaRightsCounts } from './project-rights-service.js';
import { scriptApprovalState } from './script-approval-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';
import { voiceApprovalState } from './voice-approval-service.js';

/**
 * Roadmap 130 (DEC-161): the binding project state machine. The server reads the facts (topic,
 * script and voice approval, media coverage and rights, render, video) and refuses every move
 * the lifecycle does not list or whose requirements do not hold. Moves are append-only events
 * (`project_lifecycle_events`), audited, and the coarse project status (023) that locks editing
 * follows the stage in the same transaction.
 */
export class LifecycleTransitionRefused extends Error {
  constructor(readonly blockers: LifecycleReason[]) {
    super(blockers.map((b) => b.message).join('; ') || 'Transition refused');
    this.name = 'LifecycleTransitionRefused';
  }
}

export class LifecycleConflict extends Error {
  constructor(readonly currentStage: LifecycleStage) {
    super('The project stage changed in the meantime; reload and try again');
    this.name = 'LifecycleConflict';
  }
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };
type EventRow = {
  seq: number;
  from_stage: LifecycleStage;
  to_stage: LifecycleStage;
  kind: MoveKind;
  reason: string | null;
  created_at: Date | string;
};

export type LifecycleEventDto = {
  seq: number;
  from: LifecycleStage;
  to: LifecycleStage;
  kind: MoveKind;
  reason: string | null;
  createdAt: string;
};

const toEvent = (r: EventRow): LifecycleEventDto => ({
  seq: r.seq,
  from: r.from_stage,
  to: r.to_stage,
  kind: r.kind,
  reason: r.reason,
  createdAt: new Date(r.created_at).toISOString(),
});

async function projectRow(db: Queryable, id: string, lock = false) {
  const result = await db.query<{ status: ProjectStatus }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0];
}

async function events(db: Queryable, projectId: string) {
  const rows = await db.query<EventRow>(
    `SELECT seq, from_stage, to_stage, kind, reason, created_at FROM project_lifecycle_events
     WHERE project_id = $1::uuid ORDER BY seq DESC`,
    [projectId],
  );
  return rows.rows.map(toEvent);
}

/** The stage is the last move; a project without moves is "created" (or archived, from 023). */
function stageOf(history: LifecycleEventDto[], status: ProjectStatus): LifecycleStage {
  if (history[0]) return history[0].to;
  return status === 'archived' ? 'archived' : 'created';
}

/** Facts read from the database right now. */
export async function lifecycleFacts(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<LifecycleFacts> {
  const { pool } = conn;
  await projectRow(pool, projectId);
  const topic = await pool.query<{ selected: boolean }>(
    `SELECT (p.topic_key IS NOT NULL
             OR EXISTS (SELECT 1 FROM topic_snapshots s WHERE s.project_id = p.id)) AS selected
     FROM video_projects p WHERE p.id = $1::uuid`,
    [projectId],
  );
  const script = await scriptApprovalState(conn, projectId);
  const voice = await voiceApprovalState(conn, projectId);
  const coverage = await mediaCoverageGaps(conn, projectId);
  const rights = await projectMediaRightsCounts(pool, projectId);
  const render = await pool.query<{ status: RenderFact }>(
    `SELECT j.status FROM render_jobs j JOIN project_versions v ON v.id = j.project_version_id
     WHERE v.project_id = $1::uuid AND j.deleted_at IS NULL
     ORDER BY j.created_at DESC, j.id DESC LIMIT 1`,
    [projectId],
  );
  const video = await pool.query<{ final: boolean | null; ready: boolean | null }>(
    `SELECT bool_or(final_artifact_id IS NOT NULL) AS final,
            bool_or(status IN ('ready', 'published')) AS ready
     FROM videos WHERE project_id = $1::uuid AND deleted_at IS NULL`,
    [projectId],
  );
  return {
    topicSelected: topic.rows[0]?.selected === true,
    scriptApproved: script.approval?.approved === true,
    voiceApproved: voice.status === 'current',
    mediaGaps: coverage.gaps,
    mediaRightsPending: rights.pending,
    mediaRightsBlocked: rights.blocked,
    render: render.rows[0]?.status ?? 'none',
    finalVideo: video.rows[0]?.final === true,
    videoReady: video.rows[0]?.ready === true,
  };
}

/** Stage, facts, health, every possible move with its blockers and the history. */
export async function getProjectLifecycle(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const project = await projectRow(conn.pool, projectId);
  const history = await events(conn.pool, projectId);
  const stage = stageOf(history, project.status);
  const facts = await lifecycleFacts(conn, projectId);
  return {
    version: PROJECT_LIFECYCLE_VERSION,
    stage,
    label: STAGE_LABELS[stage],
    since: history[0]?.createdAt ?? null,
    projectStatus: project.status,
    facts,
    health: lifecycleHealth(stage, facts),
    moves: lifecycleMoves(stage, facts),
    history,
  };
}

/**
 * Moves the project to `to` if the edge exists, the requirements hold and the stage is still
 * `expectedStage`. Writes the event, the audit entry and the coarse project status together.
 */
export async function moveProjectLifecycle(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: { to: LifecycleStage; expectedStage: LifecycleStage; reason: string | null },
) {
  const facts = await lifecycleFacts(conn, projectId);
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const project = await projectRow(client, projectId, true);
    const history = await events(client, projectId);
    const from = stageOf(history, project.status);
    if (from !== input.expectedStage) throw new LifecycleConflict(from);
    const decision = evaluateTransition({ from, to: input.to, facts, reason: input.reason });
    if (!decision.allowed || !decision.kind)
      throw new LifecycleTransitionRefused(decision.blockers);
    const nextStatus = projectStatusFor(input.to);
    if (nextStatus !== project.status) {
      assertProjectTransition(project.status, nextStatus);
      await client.query(
        `UPDATE video_projects SET status = $2, updated_at = now() WHERE id = $1::uuid`,
        [projectId, nextStatus],
      );
    }
    const seq = (history[0]?.seq ?? 0) + 1;
    await client.query(
      `INSERT INTO project_lifecycle_events (project_id, seq, from_stage, to_stage, kind, reason, facts)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb)`,
      [projectId, seq, from, input.to, decision.kind, input.reason, JSON.stringify(facts)],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.lifecycle_moved', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({
          seq,
          from,
          to: input.to,
          kind: decision.kind,
          status: { from: project.status, to: nextStatus },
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
  return getProjectLifecycle(conn, projectId);
}
