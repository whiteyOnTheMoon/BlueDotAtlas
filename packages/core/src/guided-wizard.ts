/**
 * Roadmap 159 (DEC-181): the guided production wizard. Eight steps, each with one main
 * action; everything that can run on its own does, and stops only for a real problem.
 * The seven-step studio (069) stays as the expert view for manual corrections.
 */
import type { ResearchBrief } from './research-brief.js';
import { checkOutline, draftOutlineFromBrief } from './outline.js';
import { LONG_FORM_MIN_SECONDS } from './script-template.js';
import type { LicenseKind, UsageContext } from './media-assets.js';
import { MAX_CLIP_RUN } from './scene-director.js';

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

/**
 * Roadmap 159 (DEC-183), step 5: which medium each scene shows. A scene with its own usable
 * medium shows it. A scene without one lets the clip of its neighbour run on (previous scene
 * first, then the next one) as long as no more than MAX_CLIP_RUN consecutive scenes share
 * the clip; otherwise the renderer draws a graphic. Scenes with a generated visual (maps,
 * diagrams) are not searched and break a run. Mirrors the scene director (135) exactly.
 */
export type MediaPlanInput = {
  segmentId: string;
  /** False for scenes the renderer builds itself (generated visual, no visual intent). */
  searchable: boolean;
  /** The scene's own usable medium (cleared rights), if any. */
  medium: { assetId: string; kind: string } | null;
};
export type MediaPlanEntry = {
  segmentId: string;
  use: 'media' | 'continue_clip' | 'generated_graphic' | 'renderer';
  /** The medium on screen (own or continued). */
  assetId: string | null;
  /** For continue_clip: the scene whose clip runs on. */
  from: 'previous' | 'next' | null;
};

export function planSceneMedia(scenes: readonly MediaPlanInput[]): MediaPlanEntry[] {
  const shown: (string | null)[] = scenes.map((s) =>
    s.searchable && s.medium?.kind === 'video' ? s.medium.assetId : null,
  );
  const run = (i: number, id: string) => {
    let n = 1;
    for (let k = i - 1; k >= 0 && shown[k] === id; k--) n++;
    for (let k = i + 1; k < shown.length && shown[k] === id; k++) n++;
    return n;
  };
  return scenes.map((s, i): MediaPlanEntry => {
    if (!s.searchable)
      return { segmentId: s.segmentId, use: 'renderer', assetId: null, from: null };
    if (s.medium)
      return { segmentId: s.segmentId, use: 'media', assetId: s.medium.assetId, from: null };
    for (const [k, from] of [
      [i - 1, 'previous'],
      [i + 1, 'next'],
    ] as const) {
      const id = shown[k];
      if (!id || run(k, id) >= MAX_CLIP_RUN) continue;
      shown[i] = id;
      return { segmentId: s.segmentId, use: 'continue_clip', assetId: id, from };
    }
    return { segmentId: s.segmentId, use: 'generated_graphic', assetId: null, from: null };
  });
}

/** License bases the wizard may confirm with one click: no share-alike, no restrictions. */
export const WIZARD_LICENSE_KINDS: readonly LicenseKind[] = [
  'public_domain',
  'government_work',
  'cc0',
  'cc_by',
  'own_work',
];

export type WizardLicense = {
  status: string;
  licenseKind: LicenseKind;
  licenseName: string | null;
  licenseVersion: string | null;
  licenseUrl: string | null;
  licenseText: string | null;
  attributionRequired: boolean;
  attribution: string | null;
  conditions: string | null;
  expiresAt: string | null;
};

/**
 * The license review the editor confirms with "Use these media": the provider's documented
 * license (099/101 proposal) recorded as cleared for preview and film. Returns null when the
 * wizard must not decide: unknown basis or third-party material (099), share-alike or other
 * restrictions, missing name, link or required credit, or a decision someone already made.
 */
export function wizardLicenseConfirmation(
  license: WizardLicense | null,
  now: Date,
):
  | (Omit<WizardLicense, 'status'> & {
      status: 'cleared';
      usageContexts: UsageContext[];
      checkedAt: string;
      reason: string;
    })
  | null {
  if (!license || license.status !== 'unreviewed') return null;
  if (!WIZARD_LICENSE_KINDS.includes(license.licenseKind)) return null;
  if (!license.licenseName || !(license.licenseUrl || license.licenseText)) return null;
  if (license.attributionRequired && !license.attribution) return null;
  if (license.expiresAt && Date.parse(license.expiresAt) <= now.getTime()) return null;
  return {
    status: 'cleared',
    licenseKind: license.licenseKind,
    licenseName: license.licenseName,
    licenseVersion: license.licenseVersion,
    licenseUrl: license.licenseUrl,
    licenseText: license.licenseText,
    attributionRequired: license.attributionRequired,
    attribution: license.attribution,
    conditions: license.conditions,
    expiresAt: license.expiresAt,
    usageContexts: ['internal_preview', 'film'],
    checkedAt: now.toISOString(),
    reason: `Confirmed in the production wizard: ${license.licenseName}${
      license.attribution ? ', credit "' + license.attribution.slice(0, 200) + '"' : ''
    }.`,
  };
}
