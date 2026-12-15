import { mediaCoverageGaps } from './media-coverage-service.js';
import { projectMediaRightsCounts } from './project-rights-service.js';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import {
  appendStepVersion,
  parseStepVersions,
  wizardSteps,
  type ApiWizardChange,
  type StepVersion,
} from '@bluedotatlas/core';
import {
  approvals,
  artifacts,
  auditEvents,
  projectVersions,
  stepProgress,
  videoProjects,
} from './schema.js';
import { ProjectConflict, ProjectNotFound } from './project-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

type StoredDraft = Record<string, unknown>;
type ReviewState = 'draft' | 'submitted';

/** Safe public-to-admin DTO: never return future raw draft keys or audit details. */
function fromRow(row: {
  id: string;
  stepNumber: number;
  status: string;
  draft: StoredDraft;
  updatedAt: Date;
}) {
  const raw = row.draft;
  const revision = raw.editRevision ?? 0;
  if (!Number.isSafeInteger(revision) || (revision as number) < 0) {
    throw new ProjectConflict();
  }
  const review = raw.reviewState ?? 'draft';
  if (review !== 'draft' && review !== 'submitted') throw new ProjectConflict();
  const notes = raw.editorNotes ?? '';
  if (typeof notes !== 'string' || notes.length > 4000) throw new ProjectConflict();
  return {
    number: row.stepNumber,
    label: wizardSteps[row.stepNumber - 1],
    status: row.status,
    notes,
    editRevision: revision as number,
    reviewState: review as ReviewState,
    updatedAt: row.updatedAt,
    // Roadmap 071: kept versions, newest first.
    versions: parseStepVersions(raw.versions).reverse(),
  };
}

/** Reads the current project version and its seven independent draft slots. */
export async function readWizard(conn: ReturnTypeOfOpenDatabase, id: string) {
  const { db, pool } = conn;
  const [project] = await db
    .select({
      id: videoProjects.id,
      title: videoProjects.title,
      status: videoProjects.status,
      currentVersion: videoProjects.currentVersion,
    })
    .from(videoProjects)
    .where(and(eq(videoProjects.id, id), isNull(videoProjects.deletedAt)));
  if (!project) throw new ProjectNotFound(id);

  const [version] = await db
    .select({ id: projectVersions.id })
    .from(projectVersions)
    .where(
      and(
        eq(projectVersions.projectId, id),
        eq(projectVersions.revision, project.currentVersion),
        isNull(projectVersions.deletedAt),
      ),
    );
  if (!version) throw new ProjectNotFound(id);
  const steps = await db
    .select({
      id: stepProgress.id,
      stepNumber: stepProgress.stepNumber,
      status: stepProgress.status,
      draft: stepProgress.draft,
      updatedAt: stepProgress.updatedAt,
    })
    .from(stepProgress)
    .where(and(eq(stepProgress.projectVersionId, version.id), isNull(stepProgress.deletedAt)))
    .orderBy(asc(stepProgress.stepNumber));
  if (steps.length !== wizardSteps.length || steps.some((item, n) => item.stepNumber !== n + 1)) {
    throw new ProjectConflict();
  }
  return {
    project,
    steps: steps.map(fromRow),
    readiness: {
      ...(await readReadiness(db, version.id)),
      // Roadmap 106: project media without an effective project rights approval.
      projectMedia: await projectMediaRightsCounts(pool, id),
      // Roadmap 109: scenes of the approved script with too little footage, no fallback.
      mediaCoverage: await mediaCoverageGaps(conn, id),
    },
  };
}

/**
 * Roadmap 070: raw facts the studio needs to explain what still blocks a render.
 * Only scope/status and counts; no decision notes, storage keys or source URIs.
 */
async function readReadiness(db: ReturnTypeOfOpenDatabase['db'], versionId: string) {
  const approvalRows = await db
    .select({ scope: approvals.scope, status: approvals.status })
    .from(approvals)
    .where(and(eq(approvals.projectVersionId, versionId), isNull(approvals.deletedAt)));
  const rightsRows = await db
    .select({ rightsStatus: artifacts.rightsStatus, n: count() })
    .from(artifacts)
    .where(and(eq(artifacts.projectVersionId, versionId), isNull(artifacts.deletedAt)))
    .groupBy(artifacts.rightsStatus);
  const tally = (...statuses: string[]) =>
    rightsRows.filter((r) => statuses.includes(r.rightsStatus)).reduce((a, r) => a + r.n, 0);
  return {
    approvals: approvalRows,
    artifacts: { unreviewed: tally('unreviewed'), blocked: tally('blocked', 'rejected') },
  };
}

/**
 * Serialized by project row then step row, respecting 031 archive locking order.
 * Compare-and-swap editRevision lives in existing JSONB, so no migration or
 * timestamp precision ambiguity. No editorial approval is set here.
 */
export async function changeWizardStep(
  { db }: ReturnTypeOfOpenDatabase,
  id: string,
  stepNumber: number,
  change: ApiWizardChange,
) {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({
        id: videoProjects.id,
        status: videoProjects.status,
        version: videoProjects.currentVersion,
      })
      .from(videoProjects)
      .where(and(eq(videoProjects.id, id), isNull(videoProjects.deletedAt)))
      .for('update');
    if (!project) throw new ProjectNotFound(id);
    if (
      project.status === 'archived' ||
      project.status === 'approved' ||
      project.status === 'in_review'
    ) {
      throw new ProjectConflict();
    }
    const [version] = await tx
      .select({ id: projectVersions.id })
      .from(projectVersions)
      .where(
        and(
          eq(projectVersions.projectId, id),
          eq(projectVersions.revision, project.version),
          isNull(projectVersions.deletedAt),
        ),
      );
    if (!version) throw new ProjectNotFound(id);
    const [step] = await tx
      .select()
      .from(stepProgress)
      .where(
        and(
          eq(stepProgress.projectVersionId, version.id),
          eq(stepProgress.stepNumber, stepNumber),
          isNull(stepProgress.deletedAt),
        ),
      )
      .for('update');
    if (!step) throw new ProjectNotFound(id);

    const before = fromRow(step);
    if (before.editRevision !== change.expectedRevision) throw new ProjectConflict();

    let notes = before.notes;
    let reviewState: ReviewState = before.reviewState;
    let eventType = 'step.draft_saved';
    const nextRevision = before.editRevision + 1;
    const stored = parseStepVersions(step.draft.versions);
    let versions: StepVersion[] | null = null;
    const keep = (reason: StepVersion['reason']) =>
      appendStepVersion(stored, {
        revision: nextRevision,
        notes: before.notes,
        reason,
        savedAt: new Date().toISOString(),
      });
    if ('notes' in change) {
      notes = change.notes;
      if (notes !== before.notes) reviewState = 'draft';
    } else if (change.action === 'submit') {
      if (!before.notes.trim()) throw new ProjectConflict();
      reviewState = 'submitted';
      eventType = 'step.review_requested';
      // A review request is a confirmation worth keeping as a version.
      if (before.reviewState !== 'submitted') versions = keep('submitted');
    } else {
      if (!before.notes.trim()) throw new ProjectConflict();
      eventType = 'step.version_saved';
      versions = keep('checkpoint');
      // Same notes already kept: idempotent, no new revision.
      if (!versions) return before;
    }
    // Repeated idempotent request is harmless; stale versions still fail above.
    if (notes === before.notes && reviewState === before.reviewState && !versions) return before;
    const [updated] = await tx
      .update(stepProgress)
      .set({
        draft: {
          ...step.draft,
          editorNotes: notes,
          editRevision: nextRevision,
          reviewState,
          versions: versions ?? stored,
        },
        updatedAt: new Date(),
      })
      .where(eq(stepProgress.id, step.id))
      .returning();
    if (!updated) throw new ProjectNotFound(id);
    await tx.insert(auditEvents).values({
      projectId: project.id,
      targetKind: 'step',
      targetId: step.id,
      eventType,
      // Metadata only: never the notes or version contents.
      details: {
        stepNumber,
        editRevision: nextRevision,
        reviewState,
        versionCount: (versions ?? stored).length,
      },
    });
    return fromRow(updated);
  });
}
