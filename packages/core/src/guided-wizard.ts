/**
 * Roadmap 159 (DEC-181): the guided production wizard. Eight steps, each with one main
 * action; everything that can run on its own does, and stops only for a real problem.
 * The seven-step studio (069) stays as the expert view for manual corrections.
 */
import type { ResearchBrief } from './research-brief.js';
import { checkOutline, draftOutlineFromBrief } from './outline.js';
import { LONG_FORM_MIN_SECONDS } from './script-template.js';

export const GUIDED_STEPS = [
  { slug: 'topic', label: 'Topic' },
  { slug: 'title', label: 'Title' },
  { slug: 'research', label: 'Research' },
  { slug: 'script', label: 'Script' },
  { slug: 'media', label: 'Media' },
  { slug: 'voice', label: 'Voice' },
  { slug: 'video', label: 'Video' },
  { slug: 'publish', label: 'Publish' },
] as const;
export type GuidedStepSlug = (typeof GUIDED_STEPS)[number]['slug'];

export const guidedStepIndex = (slug: string): number =>
  GUIDED_STEPS.findIndex((s) => s.slug === slug);

/** The title a project gets when it is started without one; step 2 replaces it. */
export const PLACEHOLDER_TITLE = 'New video';

/** Research stops collecting background once the planned film reaches this length. */
export const RESEARCH_TARGET_SECONDS = LONG_FORM_MIN_SECONDS;
/** Background rounds per research run; each round asks for pages not read before. */
export const RESEARCH_MAX_BACKGROUND_ROUNDS = 3;

export type ResearchEstimate = {
  /** Usable facts in the brief (confirmed or qualified). */
  facts: number;
  /** Of these, background facts (kind context, DEC-180). */
  background: number;
  /** Planned narration length from the material (111/114), in seconds. */
  plannedSeconds: number;
  /**
   * True when the material is enough for a script at all: the outline drafted from it passes
   * its check (114), as in the script step. Stricter brief notes (093 readiness, e.g. an
   * unconfirmed key figure) do not block, because such facts simply stay out of the script.
   */
  ready: boolean;
  /** True when the planned film reaches the 8-minute target. */
  longEnough: boolean;
};

/**
 * How long a film the current material carries: the deterministic outline (114) of the brief
 * and its template plan (111). The same rules the script step uses, so the estimate matches.
 */
export function researchEstimate(
  brief: Omit<ResearchBrief, 'generatedAt'> & Partial<Pick<ResearchBrief, 'generatedAt'>>,
): ResearchEstimate {
  const facts = brief.facts.length;
  const background = brief.facts.filter((f) => f.kind === 'context').length;
  let plannedSeconds = 0;
  let ready = false;
  if (facts > 0) {
    const outline = draftOutlineFromBrief({
      projectId: '00000000-0000-4000-8000-000000000000',
      title: brief.topic.title || 'Estimate',
      basedOn: { snapshotVersion: 1, snapshotHash: '0'.repeat(64) },
      brief,
    });
    const check = checkOutline(outline, brief);
    plannedSeconds = check.plan.totalSeconds;
    ready = check.ok;
  }
  return {
    facts,
    background,
    plannedSeconds,
    ready,
    longEnough: plannedSeconds >= RESEARCH_TARGET_SECONDS,
  };
}
