import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  approvalLevel,
  approvalLevelLabels,
  lastChanged,
  projectStatusLabels,
  renderTempo,
  topicFromBrief,
  type ApprovalLevel,
  type ProjectStatus,
  type RenderTempo,
} from '@bluedotatlas/core';
import {
  approvals,
  projectVersions,
  renderJobs,
  stepProgress,
  videoProjects,
  videos,
} from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

export type DashboardCard = {
  id: string;
  title: string;
  topic: string | null;
  status: ProjectStatus;
  statusLabel: string;
  lastChangedAt: Date;
  renderTempo: RenderTempo;
  approvalLevel: ApprovalLevel;
  approvalLabel: string;
  links: { open: string; studio: string; video: string | null };
};

/**
 * Roadmap 068: one read model per project card. Bounded to `limit` projects, five
 * batched queries, read-only (never creates or starts anything), no storage keys,
 * manifests or audit details.
 */
export async function listDashboard(
  { db }: ReturnTypeOfOpenDatabase,
  options: { limit: number; offset: number; includeArchived?: boolean },
): Promise<DashboardCard[]> {
  const projects = await db
    .select({
      id: videoProjects.id,
      title: videoProjects.title,
      topicLabel: videoProjects.topicLabel,
      status: videoProjects.status,
      currentVersion: videoProjects.currentVersion,
      updatedAt: videoProjects.updatedAt,
      versionId: projectVersions.id,
    })
    .from(videoProjects)
    .innerJoin(
      projectVersions,
      and(
        eq(projectVersions.projectId, videoProjects.id),
        eq(projectVersions.revision, videoProjects.currentVersion),
        isNull(projectVersions.deletedAt),
      ),
    )
    .where(
      and(
        isNull(videoProjects.deletedAt),
        options.includeArchived ? undefined : sql`${videoProjects.status} <> 'archived'`,
      ),
    )
    .orderBy(desc(videoProjects.updatedAt), desc(videoProjects.id))
    .limit(options.limit)
    .offset(options.offset);
  if (!projects.length) return [];
  const versionIds = projects.map((p) => p.versionId);
  const projectIds = projects.map((p) => p.id);

  const [steps, jobs, approvalRows, videoRows] = await Promise.all([
    db
      .select({
        versionId: stepProgress.projectVersionId,
        stepNumber: stepProgress.stepNumber,
        draft: stepProgress.draft,
        updatedAt: stepProgress.updatedAt,
      })
      .from(stepProgress)
      .where(
        and(inArray(stepProgress.projectVersionId, versionIds), isNull(stepProgress.deletedAt)),
      ),
    db
      .select({
        versionId: renderJobs.projectVersionId,
        status: renderJobs.status,
        progressPct: renderJobs.progressPct,
        startedAt: renderJobs.startedAt,
        finishedAt: renderJobs.finishedAt,
        videoId: renderJobs.videoId,
        createdAt: renderJobs.createdAt,
        updatedAt: renderJobs.updatedAt,
      })
      .from(renderJobs)
      .where(inArray(renderJobs.projectVersionId, versionIds))
      .orderBy(desc(renderJobs.createdAt), desc(renderJobs.id)),
    db
      .select({
        versionId: approvals.projectVersionId,
        scope: approvals.scope,
        status: approvals.status,
      })
      .from(approvals)
      .where(and(inArray(approvals.projectVersionId, versionIds), isNull(approvals.deletedAt))),
    db
      .select({
        id: videos.id,
        projectId: videos.projectId,
        status: videos.status,
        durationMs: videos.durationMs,
        finalArtifactId: videos.finalArtifactId,
        updatedAt: videos.updatedAt,
      })
      .from(videos)
      .where(and(inArray(videos.projectId, projectIds), isNull(videos.deletedAt))),
  ]);

  return projects.map((p) => {
    const mySteps = steps.filter((s) => s.versionId === p.versionId);
    const brief = mySteps.find((s) => s.stepNumber === 1)?.draft?.editorNotes;
    const latestJob = jobs.find((j) => j.versionId === p.versionId) ?? null;
    const myVideos = videoRows.filter((v) => v.projectId === p.id);
    const jobVideo = latestJob?.videoId
      ? myVideos.find((v) => v.id === latestJob.videoId)
      : undefined;
    const level = approvalLevel(
      approvalRows.filter((a) => a.versionId === p.versionId),
      myVideos,
    );
    const status = p.status as ProjectStatus;
    const id = encodeURIComponent(p.id);
    return {
      id: p.id,
      title: p.title,
      // 159: the chosen topic; projects from before the wizard fall back to their brief notes.
      topic: p.topicLabel ?? topicFromBrief(brief),
      status,
      statusLabel: projectStatusLabels[status],
      lastChangedAt: lastChanged(
        p.updatedAt,
        ...mySteps.map((s) => s.updatedAt),
        latestJob?.updatedAt,
        ...myVideos.map((v) => v.updatedAt),
      ),
      renderTempo: renderTempo(latestJob, jobVideo?.durationMs ?? null),
      approvalLevel: level,
      approvalLabel: approvalLevelLabels[level],
      links: {
        open: `/admin/projects/${id}`,
        studio: `/admin/projects/${id}/produce`,
        video: myVideos.some((v) => v.finalArtifactId) ? `/admin/projects/${id}/video` : null,
      },
    };
  });
}
