/**
 * Roadmap 133: the research handoff from step 3 (Discover Topics) to the script. Selecting a
 * topic freezes its brief, claims and source state as a snapshot (095, 132). The handoff states
 * exactly which of those data the outline and the script may use: only the facts of the frozen
 * brief, i.e. claims reviewed as confirmed or qualified. Every other claim of the snapshot is
 * listed with the reason it is excluded. It also reports whether the outline and the script are
 * built on the snapshot of the topic that is selected now.
 */
import type { ResearchBrief } from './research-brief.js';
import type { TopicSnapshotContent } from './topic-snapshot.js';

export const RESEARCH_HANDOFF_VERSION = 'research-handoff-133-v1';

export type HandoffExclusionReason = 'blocked' | 'unclear' | 'not_reviewed' | 'over_limit';

export const EXCLUSION_TEXT: Record<HandoffExclusionReason, string> = {
  blocked: 'Blocked in review: never used.',
  unclear: 'Unclear in review: only as an open question, never as a fact.',
  not_reviewed: 'Not reviewed yet: not used.',
  over_limit: 'Reviewed, but not among the facts chosen for the brief.',
};

export type HandoffIssueCode =
  'fact_without_claim' | 'fact_not_reviewed' | 'fact_without_evidence' | 'too_few_facts';

export type HandoffIssue = {
  level: 'error' | 'warning';
  code: HandoffIssueCode;
  claimId: string | null;
  text: string;
};

export type HandoffFact = {
  claimId: string;
  statement: string;
  verdict: 'confirmed' | 'qualified';
  figure: string | null;
  caveats: string[];
  activeEvidence: number | null;
};

export type HandoffExclusion = {
  claimId: string;
  statement: string;
  verdict: string;
  reason: HandoffExclusionReason;
};

export type ResearchHandoffData = {
  version: typeof RESEARCH_HANDOFF_VERSION;
  topicKey: string;
  label: string;
  facts: HandoffFact[];
  openQuestions: { claimId: string | null; text: string }[];
  excluded: HandoffExclusion[];
  reports: number;
  dataStand: string[];
  issues: HandoffIssue[];
  ok: boolean;
};

type Content = Pick<TopicSnapshotContent, 'topicKey' | 'label' | 'dataStand'> & {
  brief: Pick<ResearchBrief, 'facts' | 'uncertainties'>;
  claims?: TopicSnapshotContent['claims'];
  reports?: TopicSnapshotContent['reports'];
};

const USABLE = new Set(['confirmed', 'qualified']);

/** Minimum number of facts a script can be built on (same as the brief's readiness rule). */
export const HANDOFF_MIN_FACTS = 3;

/** What the script receives from a frozen snapshot, and what it does not receive and why. */
export function researchHandoff(content: Content): ResearchHandoffData {
  const claims = new Map((content.claims ?? []).map((c) => [c.id, c]));
  const issues: HandoffIssue[] = [];
  const facts: HandoffFact[] = content.brief.facts.map((f) => {
    const c = claims.get(f.claimId);
    if (!c) {
      issues.push({
        level: 'error',
        code: 'fact_without_claim',
        claimId: f.claimId,
        text: `The fact ${f.claimId} has no claim in the snapshot.`,
      });
    } else if (!USABLE.has(c.verdict)) {
      issues.push({
        level: 'error',
        code: 'fact_not_reviewed',
        claimId: f.claimId,
        text: `The fact ${f.claimId} is “${c.verdict}” in the snapshot, not confirmed or qualified.`,
      });
    } else if (c.activeEvidence < 1) {
      issues.push({
        level: 'warning',
        code: 'fact_without_evidence',
        claimId: f.claimId,
        text: `The fact ${f.claimId} has no active evidence in the snapshot.`,
      });
    }
    return {
      claimId: f.claimId,
      statement: f.statement,
      verdict: f.verdict,
      figure: f.figure,
      caveats: [...f.caveats],
      activeEvidence: c ? c.activeEvidence : null,
    };
  });
  if (facts.length < HANDOFF_MIN_FACTS)
    issues.push({
      level: 'warning',
      code: 'too_few_facts',
      claimId: null,
      text: `Only ${facts.length} usable facts; a script needs at least ${HANDOFF_MIN_FACTS}.`,
    });
  const factIds = new Set(facts.map((f) => f.claimId));
  const excluded: HandoffExclusion[] = [...claims.values()]
    .filter((c) => !factIds.has(c.id))
    .map((c) => ({
      claimId: c.id,
      statement: c.statement,
      verdict: c.verdict,
      reason:
        c.verdict === 'blocked'
          ? ('blocked' as const)
          : c.verdict === 'unclear'
            ? ('unclear' as const)
            : USABLE.has(c.verdict)
              ? ('over_limit' as const)
              : ('not_reviewed' as const),
    }))
    .sort((a, b) => a.claimId.localeCompare(b.claimId));
  return {
    version: RESEARCH_HANDOFF_VERSION,
    topicKey: content.topicKey,
    label: content.label,
    facts,
    openQuestions: content.brief.uncertainties.map((u) => ({ claimId: u.claimId, text: u.text })),
    excluded,
    reports: content.reports?.length ?? 0,
    dataStand: [...(content.dataStand ?? [])],
    issues,
    ok: !issues.some((i) => i.level === 'error'),
  };
}

/**
 * The claim ids a script may cite: the facts and the open questions of the handoff. Anything
 * else in an outline or script is not part of the selected, reviewed research.
 */
export function allowedClaimIds(handoff: Pick<ResearchHandoffData, 'facts' | 'openQuestions'>) {
  return new Set([
    ...handoff.facts.map((f) => f.claimId),
    ...handoff.openQuestions.flatMap((q) => (q.claimId ? [q.claimId] : [])),
  ]);
}

export type BindingState = 'none' | 'current' | 'older_snapshot' | 'other_topic';

export const BINDING_TEXT: Record<BindingState, string> = {
  none: 'Not written yet.',
  current: 'Built on the latest snapshot of the selected topic.',
  older_snapshot:
    'Built on an older snapshot: the research was updated since. Review it before approval.',
  other_topic: 'Built on a snapshot of a topic that is no longer selected.',
};

/** How an outline or script relates to the latest snapshot of the selected topic. */
export function bindingState(
  based: { snapshotVersion: number; topicKey: string | null } | null,
  latest: { version: number; topicKey: string } | null,
): BindingState {
  if (!based) return 'none';
  if (!latest) return 'older_snapshot';
  if (based.topicKey !== null && based.topicKey !== latest.topicKey) return 'other_topic';
  return based.snapshotVersion === latest.version ? 'current' : 'older_snapshot';
}
