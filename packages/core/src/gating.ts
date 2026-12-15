// Roadmap 070: transparent step prerequisites for the studio.
// Pure functions: the database service collects raw rows, the studio shows the reasons.
// Gating never hides a step. Drafts stay reachable; only release actions are blocked.

import { wizardSteps } from './status.js';

export type StudioStepInput = {
  number: number;
  notes: string;
  reviewState: 'draft' | 'submitted';
};

export type StudioReadinessInput = {
  projectStatus: string;
  steps: readonly StudioStepInput[];
  approvals: readonly { scope: string; status: string }[];
  artifacts: { unreviewed: number; blocked: number };
  /** Roadmap 106: media approved for this project whose project rights are not approved. */
  projectMedia?: { pending: number; blocked: number };
  /** Roadmap 109: scenes of the approved script with too little footage and no documented fallback. */
  mediaCoverage?: { gaps: number };
};

/** One missing prerequisite. `step` points to the studio step that resolves it, if any. */
export type GateReason = { code: string; message: string; step?: number };

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+\.[^\s<>"']+/i;

/** Minimal editorial input each step needs, with the wording shown to the editor. */
export const stepRequirements: readonly {
  step: number;
  requirement: string;
  met: (notes: string) => boolean;
}[] = [
  {
    step: 1,
    requirement: 'Add the topic in the first line of the brief',
    met: (n) =>
      (n
        .split('\n')
        .find((line) => line.trim())
        ?.trim().length ?? 0) >= 3,
  },
  {
    step: 2,
    requirement: 'Add at least one source link (https://…)',
    met: (n) => URL_PATTERN.test(n),
  },
  { step: 3, requirement: 'Describe the chosen topic or angle', met: (n) => n.trim().length > 0 },
  {
    step: 4,
    requirement: 'List the planned media or clips',
    met: (n) => n.trim().length > 0,
  },
  { step: 5, requirement: 'Write a script draft', met: (n) => n.trim().length > 0 },
  { step: 6, requirement: 'Describe the voice direction', met: (n) => n.trim().length > 0 },
  { step: 7, requirement: 'Add production notes', met: (n) => n.trim().length > 0 },
];

const label = (step: number) => wizardSteps[step - 1] ?? 'Step ' + step;

/** Missing inputs of one step, from its (possibly unsaved) notes. */
export function stepMissing(step: number, notes: string): GateReason[] {
  const rule = stepRequirements.find((r) => r.step === step);
  if (!rule || rule.met(notes)) return [];
  return [{ code: 'input_missing', message: rule.requirement, step }];
}

/** Why "Submit for editorial review" is disabled right now; empty means it is enabled. */
export function submitBlockers(state: {
  readonly: boolean;
  dirty: boolean;
  saving: boolean;
  failed: boolean;
  notes: string;
  reviewState: 'draft' | 'submitted';
}): string[] {
  if (state.readonly) return ['This project is read-only in its current status.'];
  if (state.reviewState === 'submitted') return ['Already submitted for editorial review.'];
  const reasons: string[] = [];
  if (!state.notes.trim()) reasons.push('Write notes for this step first.');
  if (state.failed) reasons.push('Resolve the save error first.');
  else if (state.dirty || state.saving) reasons.push('Wait until your changes are saved.');
  return reasons;
}

const approvalNeeds = [
  { scope: 'script', message: 'Script approval is missing', step: 5 },
  { scope: 'rights', message: 'Rights clearance is missing', step: 4 },
  { scope: 'render', message: 'Render approval is missing', step: 7 },
] as const;

/**
 * Everything that still blocks a render of the current version, in studio order.
 * Order: project state, step inputs, review submissions, media rights, approvals.
 */
export function renderBlockers(input: StudioReadinessInput): GateReason[] {
  const reasons: GateReason[] = [];
  if (input.projectStatus === 'archived')
    reasons.push({ code: 'project_archived', message: 'The project is archived' });

  for (const step of [...input.steps].sort((a, b) => a.number - b.number)) {
    for (const missing of stepMissing(step.number, step.notes))
      reasons.push({ ...missing, message: label(step.number) + ': ' + missing.message });
  }
  for (const step of input.steps) {
    if (step.reviewState !== 'submitted')
      reasons.push({
        code: 'review_missing',
        message: label(step.number) + ': not yet submitted for editorial review',
        step: step.number,
      });
  }

  if (input.artifacts.blocked > 0)
    reasons.push({
      code: 'media_blocked',
      message:
        input.artifacts.blocked +
        ' media item' +
        (input.artifacts.blocked === 1 ? ' is' : 's are') +
        ' blocked or rejected for rights reasons',
      step: 4,
    });
  if (input.artifacts.unreviewed > 0)
    reasons.push({
      code: 'media_unreviewed',
      message:
        input.artifacts.unreviewed +
        ' media item' +
        (input.artifacts.unreviewed === 1 ? ' has' : 's have') +
        ' no rights review yet',
      step: 4,
    });

  const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
  if (input.projectMedia?.blocked)
    reasons.push({
      code: 'project_media_blocked',
      message:
        plural(input.projectMedia.blocked, 'selected clip is', 'selected clips are') +
        ' blocked for this project (remove or replace them)',
      step: 4,
    });
  if (input.projectMedia?.pending)
    reasons.push({
      code: 'project_media_pending',
      message:
        plural(input.projectMedia.pending, 'selected clip waits', 'selected clips wait') +
        ' for a rights confirmation for this project',
      step: 4,
    });

  if (input.mediaCoverage?.gaps)
    reasons.push({
      code: 'media_coverage_gap',
      message:
        plural(input.mediaCoverage.gaps, 'scene lacks', 'scenes lack') +
        ' footage and has no documented fallback',
      step: 4,
    });

  const approved = new Set(
    input.approvals.filter((a) => a.status === 'approved').map((a) => a.scope),
  );
  for (const need of approvalNeeds) {
    if (!approved.has(need.scope))
      reasons.push({
        code: need.scope + '_approval_missing',
        message: need.message,
        step: need.step,
      });
  }
  return reasons;
}

/** Per step: how many inputs are missing (for the sidebar badges). */
export function stepGateSummary(steps: readonly StudioStepInput[]) {
  return steps.map((step) => {
    const missing = stepMissing(step.number, step.notes);
    return {
      number: step.number,
      missing,
      state:
        missing.length > 0
          ? ('missing' as const)
          : step.reviewState === 'submitted'
            ? ('submitted' as const)
            : ('ready' as const),
    };
  });
}
