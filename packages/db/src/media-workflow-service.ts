import { createHash } from 'node:crypto';
import {
  MEDIA_JOBS,
  mediaWorkflow,
  type MediaJob,
  type MediaWorkflowFacts,
} from '@bluedotatlas/core/media-workflow';
import { currentScriptApproval } from '@bluedotatlas/core/script-approval';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { listScriptApprovals } from './script-approval-service.js';
import { getScriptVersion } from './script-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 134 (DEC-165): reads the facts of the media workflow (topic snapshot, searches,
 * approved script, project media, selection, orchestrator attempts) and records attempts.
 * Which job is due is decided in core (`mediaWorkflow`).
 */
export async function mediaWorkflowFacts(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<MediaWorkflowFacts> {
  const p = await conn.pool.query<{ status: string; topic_key: string | null }>(
    'SELECT status, topic_key FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  const project = p.rows[0];
  if (!project) throw new ProjectNotFound(projectId);
  const snap = project.topic_key
    ? (
        await conn.pool.query<{ version: number }>(
          `SELECT version FROM topic_snapshots WHERE project_id = $1::uuid AND topic_key = $2
           ORDER BY version DESC LIMIT 1`,
          [projectId, project.topic_key],
        )
      ).rows[0]
    : undefined;
  const search = (
    await conn.pool.query<{ version: number; topic_key: string; snapshot_version: number }>(
      `SELECT version, topic_key, snapshot_version FROM media_search_runs
       WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [projectId],
    )
  ).rows[0];
  const media = await conn.pool.query<{ asset_id: string }>(
    `SELECT asset_id FROM project_media WHERE project_id = $1::uuid AND decision = 'approved'
     ORDER BY asset_id`,
    [projectId],
  );
  const latest = await getScriptVersion(conn, projectId);
  const approval = latest
    ? currentScriptApproval(latest, await listScriptApprovals(conn, projectId))
    : null;
  const scene = (
    await conn.pool.query<{ version: number; script_version: number; script_hash: string }>(
      `SELECT version, script_version, script_hash FROM scene_media_searches
       WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [projectId],
    )
  ).rows[0];
  const selection = (
    await conn.pool.query<{ version: number; script_version: number; script_hash: string }>(
      `SELECT version, script_version, script_hash FROM media_selection_versions
       WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [projectId],
    )
  ).rows[0];
  const runs = await conn.pool.query<{ job: MediaJob; fingerprint: string }>(
    'SELECT job, fingerprint FROM media_workflow_runs WHERE project_id = $1::uuid ORDER BY seq',
    [projectId],
  );
  const attempts: MediaWorkflowFacts['attempts'] = {};
  for (const r of runs.rows) (attempts[r.job] ??= []).push(r.fingerprint);
  return {
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(project.status),
    snapshot:
      project.topic_key && snap
        ? { topicKey: project.topic_key, version: Number(snap.version) }
        : null,
    initialSearch: search
      ? {
          topicKey: search.topic_key,
          snapshotVersion: Number(search.snapshot_version),
          version: Number(search.version),
        }
      : null,
    approvedMedia: media.rows.length,
    mediaFingerprint: createHash('sha256')
      .update(media.rows.map((r) => r.asset_id).join(','))
      .digest('hex')
      .slice(0, 16),
    script: {
      latestVersion: latest?.version ?? null,
      approved:
        latest && approval?.approved ? { version: latest.version, hash: latest.contentHash } : null,
    },
    sceneSearch: scene
      ? {
          scriptVersion: Number(scene.script_version),
          scriptHash: scene.script_hash,
          version: Number(scene.version),
        }
      : null,
    selection: selection
      ? {
          scriptVersion: Number(selection.script_version),
          scriptHash: selection.script_hash,
          version: Number(selection.version),
        }
      : null,
    attempts,
  };
}

export async function listMediaWorkflowRuns(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query<{
    seq: number;
    job: MediaJob;
    fingerprint: string;
    outcome: string;
    detail: string | null;
    created_at: Date;
  }>(
    `SELECT seq, job, fingerprint, outcome, detail, created_at FROM media_workflow_runs
     WHERE project_id = $1::uuid ORDER BY seq DESC LIMIT 50`,
    [projectId],
  );
  return r.rows.map((x) => ({
    seq: x.seq,
    job: x.job,
    fingerprint: x.fingerprint,
    outcome: x.outcome,
    detail: x.detail,
    createdAt: new Date(x.created_at).toISOString(),
  }));
}

/** The workflow report with its facts and the latest attempts. */
export async function getMediaWorkflow(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const facts = await mediaWorkflowFacts(conn, projectId);
  return {
    projectId,
    locked: facts.locked,
    ...mediaWorkflow(facts),
    runs: await listMediaWorkflowRuns(conn, projectId),
  };
}

/** Records one orchestrator attempt (append-only; seq per project). */
export async function recordMediaWorkflowRun(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: {
    job: MediaJob;
    fingerprint: string;
    outcome: 'created' | 'unchanged' | 'failed';
    detail?: string | null;
  },
) {
  if (!(MEDIA_JOBS as readonly string[]).includes(input.job)) throw new Error('Unknown media job');
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE',
      [projectId],
    );
    if (!locked.rowCount) throw new ProjectNotFound(projectId);
    await client.query(
      `INSERT INTO media_workflow_runs (project_id, seq, job, fingerprint, outcome, detail)
       SELECT $1::uuid, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5
       FROM media_workflow_runs WHERE project_id = $1::uuid`,
      [
        projectId,
        input.job,
        input.fingerprint.slice(0, 300),
        input.outcome,
        input.detail ? input.detail.slice(0, 300) : null,
      ],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.media_workflow_job', $2::jsonb)`,
      [projectId, JSON.stringify({ job: input.job, outcome: input.outcome })],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
