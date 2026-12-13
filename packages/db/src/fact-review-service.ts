import {
  factReviewDecisions,
  type FactReview,
  type FactReviewDecision,
} from '@bluedotatlas/core/fact-check';
import { ProjectNotFound } from './project-service.js';
import { auditEvents, scriptFactReviews } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/** Roadmap 118: append-only review decisions on fact-check findings of a project's script. */
export class FactReviewInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FactReviewInvalid';
  }
}

export async function listFactReviews(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<(FactReview & { scriptVersion: number; code: string; severity: string })[]> {
  const r = await conn.pool.query<{
    finding_id: string;
    decision: FactReviewDecision;
    note: string;
    reviewer: string;
    created_at: Date | string;
    script_version: number;
    code: string;
    severity: string;
  }>(
    `SELECT finding_id, decision, note, reviewer, created_at, script_version, code, severity
     FROM script_fact_reviews WHERE project_id = $1::uuid ORDER BY created_at, id`,
    [projectId],
  );
  return r.rows.map((x) => ({
    findingId: x.finding_id,
    decision: x.decision,
    note: x.note,
    reviewer: x.reviewer,
    createdAt: new Date(x.created_at).toISOString(),
    scriptVersion: x.script_version,
    code: x.code,
    severity: x.severity,
  }));
}

/**
 * Stores one decision. The caller passes the finding as the current report shows it; an
 * issue cannot be "accepted", and a false positive needs a reason.
 */
export async function recordFactReview(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: {
    scriptVersion: number;
    finding: { id: string; severity: 'issue' | 'warning'; code: string };
    decision: FactReviewDecision;
    note?: string;
    reviewer?: string;
  },
) {
  if (!(factReviewDecisions as readonly string[]).includes(input.decision))
    throw new FactReviewInvalid('Unknown decision');
  if (input.finding.severity === 'issue' && input.decision === 'accepted')
    throw new FactReviewInvalid(
      'An issue cannot be accepted; fix it or mark it as a false positive',
    );
  const note = (input.note ?? '').trim();
  if (input.decision === 'false_positive' && note.length < 5)
    throw new FactReviewInvalid('A false positive needs a reason (at least 5 characters)');
  const project = await conn.pool.query(
    'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!project.rows[0]) throw new ProjectNotFound(projectId);
  await conn.db.transaction(async (tx) => {
    await tx.insert(scriptFactReviews).values({
      projectId,
      scriptVersion: input.scriptVersion,
      findingId: input.finding.id,
      severity: input.finding.severity,
      code: input.finding.code,
      decision: input.decision,
      note: note.slice(0, 1000),
      reviewer: input.reviewer ?? 'admin',
    });
    await tx.insert(auditEvents).values({
      projectId,
      targetKind: 'project',
      targetId: projectId,
      eventType: 'project.fact_review',
      details: {
        scriptVersion: input.scriptVersion,
        findingId: input.finding.id,
        code: input.finding.code,
        decision: input.decision,
      },
    });
  });
  return listFactReviews(conn, projectId);
}
