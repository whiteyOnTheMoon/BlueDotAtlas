import {
  currentScriptApproval,
  dependencyState,
  scriptDependencyKinds,
  scriptFingerprint,
  type ScriptApprovalDecision,
  type ScriptApprovalRecord,
  type ScriptDependency,
  type ScriptDependencyKind,
  type ScriptFingerprint,
} from '@bluedotatlas/core/script-approval';
import { ProjectNotFound } from './project-service.js';
import { auditEvents, scriptApprovals, scriptDependencies } from './schema.js';
import { getScriptVersion, ScriptVersionConflict } from './script-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 120: ScriptApproval and dependency invalidation. Decisions and fingerprints are
 * append-only; whether an approval or a piece of voice/media/render work still holds is
 * always derived from the latest script version.
 */
export class ScriptApprovalInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScriptApprovalInvalid';
  }
}

/** The script is not in the state the action needs (no script, blockers, not approved). */
export class ScriptApprovalNotReady extends Error {
  constructor(
    message: string,
    readonly blockers: string[] = [],
  ) {
    super(message);
    this.name = 'ScriptApprovalNotReady';
  }
}

export async function listScriptApprovals(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<ScriptApprovalRecord[]> {
  const r = await conn.pool.query<{
    script_version: number;
    content_hash: string;
    decision: ScriptApprovalDecision;
    note: string;
    approver: string;
    created_at: Date | string;
  }>(
    `SELECT script_version, content_hash, decision, note, approver, created_at
     FROM script_approvals WHERE project_id = $1::uuid ORDER BY created_at, id`,
    [projectId],
  );
  return r.rows.map((x) => ({
    scriptVersion: x.script_version,
    contentHash: x.content_hash,
    decision: x.decision,
    note: x.note,
    approver: x.approver,
    createdAt: new Date(x.created_at).toISOString(),
  }));
}

export async function listScriptDependencies(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<(ScriptDependency & { createdAt: string })[]> {
  const r = await conn.pool.query<{
    kind: ScriptDependencyKind;
    ref_id: string;
    script_version: number;
    section_ids: string[];
    fingerprint: ScriptFingerprint;
    created_at: Date | string;
  }>(
    `SELECT kind, ref_id, script_version, section_ids, fingerprint, created_at
     FROM script_dependencies WHERE project_id = $1::uuid ORDER BY created_at, id`,
    [projectId],
  );
  return r.rows.map((x) => ({
    kind: x.kind,
    refId: x.ref_id,
    scriptVersion: x.script_version,
    sectionIds: x.section_ids,
    fingerprint: x.fingerprint,
    createdAt: new Date(x.created_at).toISOString(),
  }));
}

/** Latest script, its approval state and every dependency with its derived status. */
export async function scriptApprovalState(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const latest = await getScriptVersion(conn, projectId);
  const history = await listScriptApprovals(conn, projectId);
  const deps = await listScriptDependencies(conn, projectId);
  if (!latest) return { latest: null, approval: null, history, dependencies: [] };
  const approval = currentScriptApproval(latest, history);
  return {
    latest: { version: latest.version, contentHash: latest.contentHash },
    approval,
    history,
    dependencies: deps.map(({ fingerprint, ...d }) => ({
      ...d,
      ...dependencyState({ ...d, fingerprint }, latest.document, approval.approved),
    })),
  };
}

export async function recordScriptApproval(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: {
    scriptVersion: number;
    decision: ScriptApprovalDecision;
    note?: string;
    /** Why the version cannot be approved (computed by the caller from 118/119). */
    blockers: string[];
    approver?: string;
  },
) {
  const note = (input.note ?? '').trim();
  if (input.decision === 'revoked' && note.length < 5)
    throw new ScriptApprovalInvalid('Revoking needs a reason (at least 5 characters)');
  const latest = await getScriptVersion(conn, projectId);
  if (!latest) throw new ScriptApprovalNotReady('The project has no script yet');
  if (latest.version !== input.scriptVersion) throw new ScriptVersionConflict(latest.version);
  const state = currentScriptApproval(latest, await listScriptApprovals(conn, projectId));
  if (input.decision === 'approved') {
    if (input.blockers.length)
      throw new ScriptApprovalNotReady('The script cannot be approved yet', input.blockers);
    if (state.approved) throw new ScriptApprovalNotReady('This version is already approved');
  } else if (!state.approved) {
    throw new ScriptApprovalNotReady('This version is not approved');
  }
  await conn.db.transaction(async (tx) => {
    await tx.insert(scriptApprovals).values({
      projectId,
      scriptVersion: latest.version,
      contentHash: latest.contentHash,
      decision: input.decision,
      note: note.slice(0, 1000),
      approver: input.approver ?? 'admin',
    });
    await tx.insert(auditEvents).values({
      projectId,
      targetKind: 'project',
      targetId: projectId,
      eventType: 'project.script_approval',
      details: {
        scriptVersion: latest.version,
        contentHash: latest.contentHash,
        decision: input.decision,
      },
    });
  });
  return scriptApprovalState(conn, projectId);
}

/**
 * Records that voice, media or render work was made from the latest script. Only an
 * approved script version can be the basis of downstream work.
 */
export async function recordScriptDependency(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: {
    kind: ScriptDependencyKind;
    refId: string;
    scriptVersion: number;
    sectionIds?: string[];
  },
) {
  if (!(scriptDependencyKinds as readonly string[]).includes(input.kind))
    throw new ScriptApprovalInvalid('Unknown dependency kind');
  const refId = input.refId.trim();
  if (!refId || refId.length > 120) throw new ScriptApprovalInvalid('refId must be 1–120 chars');
  const latest = await getScriptVersion(conn, projectId);
  if (!latest) throw new ProjectNotFound(projectId);
  if (latest.version !== input.scriptVersion) throw new ScriptVersionConflict(latest.version);
  const approval = currentScriptApproval(latest, await listScriptApprovals(conn, projectId));
  if (!approval.approved)
    throw new ScriptApprovalNotReady('Approve this script version before voice, media or render');
  const sectionIds = [...new Set(input.sectionIds ?? [])];
  const known = new Set(latest.document.sections.map((s) => s.id));
  const unknown = sectionIds.filter((id) => !known.has(id));
  if (unknown.length) throw new ScriptApprovalInvalid('Unknown section: ' + unknown[0]);
  const fingerprint = scriptFingerprint(latest.document);
  await conn.db.transaction(async (tx) => {
    await tx.insert(scriptDependencies).values({
      projectId,
      kind: input.kind,
      refId,
      scriptVersion: latest.version,
      sectionIds,
      fingerprint: fingerprint as unknown as Record<string, unknown>,
    });
    await tx.insert(auditEvents).values({
      projectId,
      targetKind: 'project',
      targetId: projectId,
      eventType: 'project.script_dependency',
      details: { kind: input.kind, refId, scriptVersion: latest.version, sectionIds },
    });
  });
  return scriptApprovalState(conn, projectId);
}
