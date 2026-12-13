import { getNarrationTake } from './narration-service.js';
import { ProjectNotFound } from './project-service.js';
import { scriptApprovalState } from './script-approval-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 129: VoiceApproval. Records are append-only and numbered per project; the latest
 * record decides. `approvedNarration` is the only way render work obtains narration: it
 * returns the approved take only while that approval is still current (not revoked, same
 * script version, script approved, narration not marked for recheck).
 */
export type VoiceApprovalDto = {
  id: string;
  version: number;
  takeId: string;
  decision: 'approved' | 'revoked';
  scriptVersion: number;
  timingVersion: string;
  timingHash: string;
  durationSeconds: number;
  timeline: Record<string, unknown>;
  timelineUpdate: Record<string, unknown> | null;
  note: string | null;
  createdAt: string;
};

export class VoiceApprovalConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceApprovalConflict';
  }
}

type Row = {
  id: string;
  version: number;
  take_id: string;
  decision: 'approved' | 'revoked';
  script_version: number;
  timing_version: string;
  timing_hash: string;
  duration_seconds: number;
  timeline: Record<string, unknown>;
  timeline_update: Record<string, unknown> | null;
  note: string | null;
  created_at: Date;
};

const dto = (r: Row): VoiceApprovalDto => ({
  id: r.id,
  version: r.version,
  takeId: r.take_id,
  decision: r.decision,
  scriptVersion: r.script_version,
  timingVersion: r.timing_version,
  timingHash: r.timing_hash,
  durationSeconds: Number(r.duration_seconds),
  timeline: r.timeline,
  timelineUpdate: r.timeline_update,
  note: r.note,
  createdAt: r.created_at.toISOString(),
});

export async function listVoiceApprovals(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query<Row>(
    `SELECT * FROM voice_approvals WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 50`,
    [projectId],
  );
  return r.rows.map(dto);
}

/**
 * Appends an approval or revocation. `expectedVersion` is the latest version the caller saw
 * (0 for none): a concurrent decision makes the call fail instead of silently stacking.
 */
export async function recordVoiceApproval(
  conn: ReturnTypeOfOpenDatabase,
  input: {
    projectId: string;
    expectedVersion: number;
    takeId: string;
    decision: 'approved' | 'revoked';
    scriptVersion: number;
    timingVersion: string;
    timingHash: string;
    durationSeconds: number;
    timeline: Record<string, unknown>;
    timelineUpdate: Record<string, unknown> | null;
    note: string | null;
  },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const project = await client.query(
      'SELECT id FROM video_projects WHERE id = $1::uuid FOR UPDATE',
      [input.projectId],
    );
    if (!project.rowCount) throw new ProjectNotFound(input.projectId);
    const last = await client.query<{ version: number }>(
      'SELECT coalesce(max(version), 0)::int AS version FROM voice_approvals WHERE project_id = $1::uuid',
      [input.projectId],
    );
    const current = last.rows[0]!.version;
    if (current !== input.expectedVersion)
      throw new VoiceApprovalConflict(
        `The voice approval changed meanwhile (now v${current}); reload and decide again`,
      );
    const inserted = await client.query<Row>(
      `INSERT INTO voice_approvals (project_id, version, take_id, decision, script_version,
         timing_version, timing_hash, duration_seconds, timeline, timeline_update, note)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)
       RETURNING *`,
      [
        input.projectId,
        current + 1,
        input.takeId,
        input.decision,
        input.scriptVersion,
        input.timingVersion,
        input.timingHash,
        input.durationSeconds,
        JSON.stringify(input.timeline),
        input.timelineUpdate === null ? null : JSON.stringify(input.timelineUpdate),
        input.note,
      ],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.voice_approval', $2::jsonb)`,
      [
        input.projectId,
        JSON.stringify({
          version: current + 1,
          takeId: input.takeId,
          decision: input.decision,
          scriptVersion: input.scriptVersion,
          timingHash: input.timingHash,
          recheckSections:
            (input.timelineUpdate as { recheckSections?: string[] } | null)?.recheckSections ?? [],
        }),
      ],
    );
    await client.query('COMMIT');
    return dto(inserted.rows[0]!);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type VoiceApprovalState = {
  /** 'none': nothing approved (or revoked); 'stale': approved, but no longer valid. */
  status: 'current' | 'stale' | 'none';
  reasons: string[];
  latest: VoiceApprovalDto | null;
  /** The approval in force (approved record), whether current or stale. */
  approval: VoiceApprovalDto | null;
  history: VoiceApprovalDto[];
};

export async function voiceApprovalState(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<VoiceApprovalState> {
  const history = await listVoiceApprovals(conn, projectId);
  const latest = history[0] ?? null;
  if (!latest)
    return {
      status: 'none',
      reasons: ['No narration is approved yet'],
      latest,
      approval: null,
      history,
    };
  if (latest.decision === 'revoked')
    return {
      status: 'none',
      reasons: [`The approval of narration v${latest.version - 1} was revoked`],
      latest,
      approval: null,
      history,
    };
  const script = await scriptApprovalState(conn, projectId);
  const reasons: string[] = [];
  if (script.latest?.version !== latest.scriptVersion)
    reasons.push(
      `The script changed since the approval (v${latest.scriptVersion} → v${script.latest?.version ?? '–'})`,
    );
  if (!script.approval?.approved) reasons.push('The current script version is not approved');
  const dependency = script.dependencies.find(
    (d) => d.kind === 'voice' && d.refId === 'take-' + latest.takeId,
  );
  if (!dependency) reasons.push('The approved take is not registered as voice work');
  else if (dependency.status === 'recheck') reasons.push(...dependency.reasons);
  return {
    status: reasons.length ? 'stale' : 'current',
    reasons: [...new Set(reasons)],
    latest,
    approval: latest,
    history,
  };
}

/**
 * The renderer's only source of narration: the approved take while its approval is current,
 * otherwise `null` with the reasons.
 */
export async function approvedNarration(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const state = await voiceApprovalState(conn, projectId);
  if (state.status !== 'current' || !state.approval)
    return { narration: null, reasons: state.reasons, state };
  const take = await getNarrationTake(conn, projectId, state.approval.takeId);
  if (!take || take.status !== 'succeeded')
    return { narration: null, reasons: ['The approved take is not available'], state };
  return { narration: { approval: state.approval, take }, reasons: [], state };
}
