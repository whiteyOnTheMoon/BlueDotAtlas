import type { ProjectStatus } from './status.js';

/**
 * Roadmap 130 (DEC-161): the binding project state machine from "created" to "published".
 * Every stage has cumulative requirements that are checked against facts the server reads from
 * the database (topic, script and voice approval, media coverage and rights, render, video).
 * Only listed edges are allowed: forward one stage at a time, back ("Rücksprung") to an
 * earlier work stage with a reason, render retry after a failure, archive from anywhere.
 * Pure functions: the database collects the facts and stores the events.
 */
export const PROJECT_LIFECYCLE_VERSION = 'project-lifecycle-130-v1';

export const lifecycleStages = [
  'created',
  'topic_selected',
  'script_approved',
  'voice_approved',
  'media_ready',
  'rendering',
  'render_failed',
  'rendered',
  'in_review',
  'approved',
  'published',
  'archived',
] as const;
export type LifecycleStage = (typeof lifecycleStages)[number];

export const STAGE_LABELS: Record<LifecycleStage, string> = {
  created: 'Created',
  topic_selected: 'Topic selected',
  script_approved: 'Script approved',
  voice_approved: 'Voice approved',
  media_ready: 'Media ready',
  rendering: 'Rendering',
  render_failed: 'Render failed',
  rendered: 'Rendered',
  in_review: 'In review',
  approved: 'Approved',
  published: 'Published',
  archived: 'Archived',
};

export type RenderFact = 'none' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type LifecycleFacts = {
  topicSelected: boolean;
  scriptApproved: boolean;
  voiceApproved: boolean;
  /** Scenes of the approved script with a gap and no documented fallback (109). */
  mediaGaps: number;
  /** Project media without an effective project rights approval (106). */
  mediaRightsPending: number;
  mediaRightsBlocked: number;
  /** Status of the project's latest render job. */
  render: RenderFact;
  /** A video of the project has its final file. */
  finalVideo: boolean;
  /** A video of the project is ready (or already published). */
  videoReady: boolean;
};

export type LifecycleReason = { code: string; message: string };
export type MoveKind = 'forward' | 'back' | 'retry' | 'archive';
export type LifecycleMove = {
  to: LifecycleStage;
  kind: MoveKind;
  allowed: boolean;
  blockers: LifecycleReason[];
};

export const REASON_MIN = 10;
export const REASON_MAX = 500;
/** Stages a back move may return to. */
const WORK_STAGES: readonly LifecycleStage[] = [
  'topic_selected',
  'script_approved',
  'voice_approved',
  'media_ready',
];

const forward: Partial<Record<LifecycleStage, readonly LifecycleStage[]>> = {
  created: ['topic_selected'],
  topic_selected: ['script_approved'],
  script_approved: ['voice_approved'],
  voice_approved: ['media_ready'],
  media_ready: ['rendering'],
  rendering: ['rendered', 'render_failed'],
  rendered: ['in_review'],
  in_review: ['approved'],
  approved: ['published'],
};

const order = (s: LifecycleStage) => lifecycleStages.indexOf(s);

/** Every edge out of a stage with its kind; archived has none. */
export function lifecycleEdges(from: LifecycleStage): { to: LifecycleStage; kind: MoveKind }[] {
  if (from === 'archived') return [];
  const edges: { to: LifecycleStage; kind: MoveKind }[] = (forward[from] ?? []).map((to) => ({
    to,
    kind: 'forward' as const,
  }));
  if (from === 'render_failed') edges.push({ to: 'rendering', kind: 'retry' });
  // Back to an earlier work stage: changes requested, a failed render, a stale approval.
  for (const to of WORK_STAGES) {
    if (order(to) < order(from) && from !== 'published') edges.push({ to, kind: 'back' });
  }
  // A published film can only be withdrawn to "approved".
  if (from === 'published') edges.push({ to: 'approved', kind: 'back' });
  edges.push({ to: 'archived', kind: 'archive' });
  return edges;
}

function need(ok: boolean, code: string, message: string, into: LifecycleReason[]) {
  if (!ok) into.push({ code, message });
}

/** Cumulative requirements of a stage that the facts do not meet. */
export function stageRequirements(stage: LifecycleStage, f: LifecycleFacts): LifecycleReason[] {
  const r: LifecycleReason[] = [];
  if (stage === 'created' || stage === 'archived') return r;
  need(f.topicSelected, 'topic_missing', 'No topic is selected', r);
  if (stage === 'topic_selected') return r;
  need(f.scriptApproved, 'script_not_approved', 'The current script version is not approved', r);
  if (stage === 'script_approved') return r;
  need(f.voiceApproved, 'voice_not_approved', 'No current narration approval', r);
  if (stage === 'voice_approved') return r;
  need(
    f.mediaGaps === 0,
    'media_gaps',
    `${f.mediaGaps} scene(s) lack footage without a documented fallback`,
    r,
  );
  need(
    f.mediaRightsBlocked === 0,
    'media_rights_blocked',
    `${f.mediaRightsBlocked} project medium/media with blocked rights`,
    r,
  );
  need(
    f.mediaRightsPending === 0,
    'media_rights_pending',
    `${f.mediaRightsPending} project medium/media without a rights approval`,
    r,
  );
  if (stage === 'media_ready') return r;
  if (stage === 'rendering') {
    need(
      f.render === 'queued' || f.render === 'running',
      'render_not_started',
      'No render job is queued or running',
      r,
    );
    return r;
  }
  if (stage === 'render_failed') {
    need(
      f.render === 'failed' || f.render === 'cancelled',
      'render_not_failed',
      'The latest render job did not fail',
      r,
    );
    return r;
  }
  need(
    f.render === 'succeeded',
    'render_not_succeeded',
    'The latest render job did not succeed',
    r,
  );
  need(f.finalVideo, 'final_video_missing', 'No video with a final file', r);
  if (stage === 'published') need(f.videoReady, 'video_not_ready', 'No video is ready', r);
  return r;
}

/** Server-side decision for one move. */
export function evaluateTransition(input: {
  from: LifecycleStage;
  to: LifecycleStage;
  facts: LifecycleFacts;
  reason?: string | null;
}): { allowed: boolean; kind: MoveKind | null; blockers: LifecycleReason[] } {
  const edge = lifecycleEdges(input.from).find((e) => e.to === input.to);
  if (!edge)
    return {
      allowed: false,
      kind: null,
      blockers: [
        {
          code: 'transition_not_allowed',
          message: `${STAGE_LABELS[input.from]} cannot move to ${STAGE_LABELS[input.to]}`,
        },
      ],
    };
  const blockers = stageRequirements(input.to, input.facts);
  if (edge.kind === 'back' || edge.kind === 'archive') {
    const length = (input.reason ?? '').trim().length;
    if (length < REASON_MIN || length > REASON_MAX)
      blockers.push({
        code: 'reason_required',
        message: `A reason of ${REASON_MIN}–${REASON_MAX} characters is required`,
      });
  }
  return { allowed: blockers.length === 0, kind: edge.kind, blockers };
}

/** All moves out of a stage with their blockers (the reason is not known yet). */
export function lifecycleMoves(from: LifecycleStage, facts: LifecycleFacts): LifecycleMove[] {
  return lifecycleEdges(from).map(({ to, kind }) => {
    const blockers = stageRequirements(to, facts);
    return { to, kind, allowed: blockers.length === 0, blockers };
  });
}

/**
 * Whether the facts still hold for the current stage. A stale stage (e.g. the script changed
 * after "script approved") names the latest work stage whose requirements still hold.
 */
export function lifecycleHealth(stage: LifecycleStage, facts: LifecycleFacts) {
  // Render progress is shown by the render itself; review stages need the rendered film.
  const check: LifecycleStage =
    stage === 'rendering' || stage === 'render_failed' ? 'media_ready' : stage;
  const reasons = stageRequirements(check, facts);
  if (!reasons.length) return { status: 'ok' as const, reasons, suggestedBack: null };
  const holds = WORK_STAGES.filter(
    (s) => order(s) < order(stage) && !stageRequirements(s, facts).length,
  );
  return {
    status: 'stale' as const,
    reasons,
    suggestedBack: holds.length ? holds[holds.length - 1]! : null,
  };
}

/** The coarse project status (023) that locks editing follows the lifecycle stage. */
export function projectStatusFor(stage: LifecycleStage): ProjectStatus {
  if (stage === 'created') return 'draft';
  if (stage === 'in_review') return 'in_review';
  if (stage === 'approved' || stage === 'published') return 'approved';
  if (stage === 'archived') return 'archived';
  return 'in_progress';
}

export function isLifecycleStage(value: unknown): value is LifecycleStage {
  return typeof value === 'string' && (lifecycleStages as readonly string[]).includes(value);
}

export class LifecycleInputInvalid extends Error {
  constructor(readonly field: string) {
    super('Invalid lifecycle input: ' + field);
    this.name = 'LifecycleInputInvalid';
  }
}

/** Body of a move: exactly `to`, `expectedStage` and an optional `reason`. */
export function parseLifecycleMove(body: unknown): {
  to: LifecycleStage;
  expectedStage: LifecycleStage;
  reason: string | null;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new LifecycleInputInvalid('body');
  const b = body as Record<string, unknown>;
  for (const key of Object.keys(b))
    if (!['to', 'expectedStage', 'reason'].includes(key)) throw new LifecycleInputInvalid(key);
  if (!isLifecycleStage(b.to)) throw new LifecycleInputInvalid('to');
  if (!isLifecycleStage(b.expectedStage)) throw new LifecycleInputInvalid('expectedStage');
  if (b.reason !== undefined && b.reason !== null) {
    if (typeof b.reason !== 'string' || b.reason.length > REASON_MAX)
      throw new LifecycleInputInvalid('reason');
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(b.reason))
      throw new LifecycleInputInvalid('reason');
  }
  const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim() : null;
  return { to: b.to, expectedStage: b.expectedStage, reason };
}
