/**
 * Roadmap 117: realistic run time from the narration. Word count and voice pace plus the
 * pauses the film actually uses (calibrated on the accepted 10-minute film 063 v2g: intro
 * 3 s, 1 s between paragraphs, 3 s between chapters, 6 s outro). When the material is too
 * thin for a long film the estimator says so and points only to reviewed brief material that
 * the script does not use yet — it never proposes filler or invented facts.
 */
import type { ResearchBrief } from './research-brief.js';
import { wordCount, type ScriptDocumentV1 } from './script-model.js';
import {
  LONG_FORM_MAX_SECONDS,
  LONG_FORM_MIN_SECONDS,
  NARRATION_WORDS_PER_SECOND,
  SHORT_FORM_MIN_SECONDS,
  sectionTemplate,
} from './script-template.js';

export const DURATION_ESTIMATOR_VERSION = 'duration-117-v1';

/** Measured on 063 v2g (Gemini voice Kore): words/2.1 already include in-paragraph pauses. */
export const FILM_TIMING = {
  wordsPerSecond: NARRATION_WORDS_PER_SECOND,
  introSeconds: 3,
  paragraphGapSeconds: 1,
  sectionGapSeconds: 3,
  outroSeconds: 6,
} as const;

export type DurationOptions = Partial<{ -readonly [K in keyof typeof FILM_TIMING]: number }>;

export type SectionDuration = {
  sectionId: string;
  key: string;
  words: number;
  speechSeconds: number;
  /** Speech plus gaps between its segments. */
  seconds: number;
  maxSeconds: number;
  overBudget: boolean;
};

export type DurationSuggestion = { claimId: string; text: string; section: string };

export type ScriptDurationEstimate = {
  version: typeof DURATION_ESTIMATOR_VERSION;
  words: number;
  speechSeconds: number;
  totalSeconds: number;
  minutes: number;
  sections: SectionDuration[];
  format: 'long_form' | 'short_form' | 'too_short';
  warnings: string[];
  /** Reviewed brief material not used yet; empty means: keep the film short. */
  unusedMaterial: DurationSuggestion[];
  timing: typeof FILM_TIMING;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function estimateScriptDuration(
  script: ScriptDocumentV1,
  brief?: Pick<ResearchBrief, 'facts' | 'uncertainties'> | null,
  options: DurationOptions = {},
): ScriptDurationEstimate {
  const t = { ...FILM_TIMING, ...options };
  const sections: SectionDuration[] = script.sections.map((s) => {
    const words = s.segments.reduce((n, g) => n + wordCount(g.text), 0);
    const speechSeconds = words / t.wordsPerSecond;
    const seconds = speechSeconds + Math.max(0, s.segments.length - 1) * t.paragraphGapSeconds;
    const maxSeconds = sectionTemplate(s.key).maxSeconds;
    return {
      sectionId: s.id,
      key: s.key,
      words,
      speechSeconds: round1(speechSeconds),
      seconds: round1(seconds),
      maxSeconds,
      overBudget: seconds > maxSeconds,
    };
  });
  const words = sections.reduce((n, s) => n + s.words, 0);
  const speechSeconds = words / t.wordsPerSecond;
  const totalSeconds =
    t.introSeconds +
    sections.reduce((n, s) => n + s.seconds, 0) +
    Math.max(0, sections.length - 1) * t.sectionGapSeconds +
    t.outroSeconds;

  const warnings: string[] = [];
  for (const s of sections.filter((x) => x.overBudget))
    warnings.push(
      `${sectionTemplate(s.key as never).title} runs ~${Math.round(s.seconds)} s, above its ${s.maxSeconds} s budget; tighten it.`,
    );

  const cited = new Set(
    script.sections.flatMap((s) => s.segments.flatMap((g) => g.sourceRefs.map((r) => r.claimId))),
  );
  const unusedMaterial: DurationSuggestion[] = brief
    ? [
        ...brief.facts
          .filter((f) => !cited.has(f.claimId))
          .map((f) => ({ claimId: f.claimId, text: f.statement, section: 'event or science' })),
        ...brief.uncertainties
          .filter((u) => u.claimId && !cited.has(u.claimId))
          .map((u) => ({ claimId: u.claimId!, text: u.text, section: 'consequences' })),
      ]
    : [];

  let format: ScriptDurationEstimate['format'];
  if (totalSeconds < SHORT_FORM_MIN_SECONDS) format = 'too_short';
  else if (totalSeconds < LONG_FORM_MIN_SECONDS) format = 'short_form';
  else format = 'long_form';
  if (format !== 'long_form') {
    warnings.push(
      unusedMaterial.length
        ? `~${round1(totalSeconds / 60)} min. ${unusedMaterial.length} reviewed point(s) from the brief are not used yet; add them only if they serve the story — otherwise keep the film short.`
        : `~${round1(totalSeconds / 60)} min and no unused reviewed material: keep the film short or wait for new reviewed facts. Do not stretch it.`,
    );
  }
  if (totalSeconds > LONG_FORM_MAX_SECONDS)
    warnings.push(
      `~${round1(totalSeconds / 60)} min is above 10 minutes; a longer film needs a written reason.`,
    );

  return {
    version: DURATION_ESTIMATOR_VERSION,
    words,
    speechSeconds: round1(speechSeconds),
    totalSeconds: round1(totalSeconds),
    minutes: round1(totalSeconds / 60),
    sections,
    format,
    warnings,
    unusedMaterial,
    timing: t as typeof FILM_TIMING,
  };
}
