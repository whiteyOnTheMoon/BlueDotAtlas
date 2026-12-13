// Roadmap 068: pure derivations for the admin dashboard project cards.
// The database service collects raw rows; these functions turn them into labels.

import type { ApprovalStatus, ProjectStatus, RenderJobStatus, VideoStatus } from './status.js';

/** Approval ladder, lowest to highest. A project's level is the highest approved rung. */
export const approvalLevels = [
  'none',
  'script',
  'rights',
  'render',
  'publish',
  'published',
] as const;
export type ApprovalLevel = (typeof approvalLevels)[number];

export const approvalLevelLabels: Record<ApprovalLevel, string> = {
  none: 'No approval yet',
  script: 'Script approved',
  rights: 'Rights cleared',
  render: 'Render approved',
  publish: 'Cleared to publish',
  published: 'Published',
};

/**
 * Highest approval of the current version. Rungs count only when every lower rung is
 * approved too, so a stray "publish" approval without rights clearance is not shown as
 * "Cleared to publish". A published video always wins.
 */
export function approvalLevel(
  approvals: readonly { scope: string; status: ApprovalStatus | string }[],
  videos: readonly { status: VideoStatus | string }[] = [],
): ApprovalLevel {
  if (videos.some((v) => v.status === 'published')) return 'published';
  const approved = new Set(approvals.filter((a) => a.status === 'approved').map((a) => a.scope));
  let level: ApprovalLevel = 'none';
  for (const rung of ['script', 'rights', 'render', 'publish'] as const) {
    if (!approved.has(rung)) break;
    level = rung;
  }
  return level;
}

export type RenderTempo =
  | { state: 'none'; label: string }
  | { state: 'queued' | 'running' | 'failed' | 'cancelled'; label: string; progressPct: number }
  | {
      state: 'succeeded';
      label: string;
      minutesPerFilmMinute: number | null;
      renderMinutes: number | null;
    };

/**
 * Render tempo from the latest render job of the current version: progress while it
 * runs, and wall-clock minutes per film minute after success (the 061 benchmark unit).
 */
export function renderTempo(
  job: {
    status: RenderJobStatus | string;
    progressPct: number;
    startedAt: Date | null;
    finishedAt: Date | null;
  } | null,
  filmDurationMs: number | null = null,
): RenderTempo {
  if (!job) return { state: 'none', label: 'No render yet' };
  const pct = Math.max(0, Math.min(100, Math.round(job.progressPct)));
  switch (job.status) {
    case 'queued':
      return { state: 'queued', label: 'Render queued', progressPct: pct };
    case 'running':
      return { state: 'running', label: `Rendering · ${pct} %`, progressPct: pct };
    case 'failed':
      return { state: 'failed', label: `Render failed at ${pct} %`, progressPct: pct };
    case 'cancelled':
      return { state: 'cancelled', label: 'Render cancelled', progressPct: pct };
    case 'succeeded': {
      const ms =
        job.startedAt && job.finishedAt ? job.finishedAt.getTime() - job.startedAt.getTime() : null;
      const renderMinutes = ms !== null && ms >= 0 ? Math.round((ms / 60000) * 10) / 10 : null;
      const perMinute =
        renderMinutes !== null && filmDurationMs && filmDurationMs > 0
          ? Math.round((renderMinutes / (filmDurationMs / 60000)) * 10) / 10
          : null;
      const label =
        perMinute !== null
          ? `${perMinute} min per film minute`
          : renderMinutes !== null
            ? `Rendered in ${renderMinutes} min`
            : 'Rendered';
      return { state: 'succeeded', label, minutesPerFilmMinute: perMinute, renderMinutes };
    }
    default:
      return { state: 'none', label: 'No render yet' };
  }
}

/** Topic: first non-empty line of the "New Video" brief (step 1 notes), max 120 chars. */
export function topicFromBrief(notes: unknown): string | null {
  if (typeof notes !== 'string') return null;
  const line = notes
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

export const projectStatusLabels: Record<ProjectStatus, string> = {
  draft: 'Draft',
  in_progress: 'In progress',
  in_review: 'In review',
  approved: 'Approved',
  archived: 'Archived',
};

/** Most recent of several optional timestamps (project row, steps, jobs, videos). */
export function lastChanged(...dates: (Date | null | undefined)[]): Date {
  const valid = dates.filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
  if (!valid.length) throw new Error('lastChanged needs at least one date');
  return new Date(Math.max(...valid.map((d) => d.getTime())));
}
