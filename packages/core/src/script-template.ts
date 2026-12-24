/**
 * Roadmap 111: documentary dramaturgy as a template. A regular blueDotAtlas film follows
 * hook → context → event → science → consequences → conclusion. Every section has a purpose,
 * a time budget and allowed exceptions. Budgets come from the material that actually exists
 * (usable points per section), never from the 8–10 minute target: a thin topic gets a shorter
 * film or is rejected, it is never padded (PRD, video-acceptance V02).
 */

export const SCRIPT_TEMPLATE_VERSION = 'script-template-111-v1';

/** Mean narration pace measured on the 9-minute pilot (063, v2g: 1121 words in 532.95 s). */
export const NARRATION_WORDS_PER_SECOND = 2.1;

/** Regular long-form window (PRD): 8–10 minutes, only when the material carries it. */
export const LONG_FORM_MIN_SECONDS = 480;
export const LONG_FORM_MAX_SECONDS = 600;
/** Below this a film is not worth making as a documentary at all. */
export const SHORT_FORM_MIN_SECONDS = 150;

export const SCRIPT_SECTIONS = [
  'hook',
  'context',
  'event',
  'science',
  'consequences',
  'conclusion',
] as const;
export type ScriptSectionKey = (typeof SCRIPT_SECTIONS)[number];

export type SectionTemplate = {
  key: ScriptSectionKey;
  title: string;
  /** What the section has to achieve for the viewer. */
  purpose: string;
  required: boolean;
  /** Usable points (facts, mechanisms, consequences …) the section needs at least. */
  minPoints: number;
  /** Narration seconds one point carries, including its visual explanation. */
  secondsPerPoint: number;
  minSeconds: number;
  maxSeconds: number;
  /** Deviations the template allows, each needing a written reason in the outline. */
  exceptions: string[];
  /** Things this section must never do. */
  never: string[];
};

export const SCRIPT_TEMPLATE: readonly SectionTemplate[] = [
  {
    key: 'hook',
    title: 'Hook',
    purpose:
      'Open with the single most striking verified fact or image and the question the film answers.',
    required: true,
    minPoints: 1,
    secondsPerPoint: 15,
    minSeconds: 10,
    maxSeconds: 40,
    exceptions: [
      'May start in the middle of the event (cold open) when the chronology is the strongest material.',
    ],
    never: [
      'Use a figure that is not a confirmed key figure.',
      'Promise more than the film delivers or dramatise beyond the evidence.',
    ],
  },
  {
    key: 'context',
    title: 'Context',
    purpose: 'Place and time: where this happens, why the place matters, what normal looks like.',
    required: true,
    minPoints: 1,
    secondsPerPoint: 25,
    minSeconds: 20,
    // 139 (DEC-180): room for background explanation (was 90 s).
    maxSeconds: 150,
    exceptions: ['May merge with the event section for a single, short event.'],
    never: ['Generic geography that does not help understand the event.'],
  },
  {
    key: 'event',
    title: 'Event',
    purpose: 'What happened, in order, with dated observations and the key figures.',
    required: true,
    minPoints: 2,
    secondsPerPoint: 30,
    minSeconds: 45,
    maxSeconds: 180,
    exceptions: [
      'For slow processes (ice, drought) the event can be a trend over years instead of a day-by-day chronology.',
    ],
    never: ['Report a date or number the brief does not contain.'],
  },
  {
    key: 'science',
    title: 'Scientific background',
    purpose: 'Explain the mechanism behind the event, ideally with a map, chart or animation.',
    required: false,
    minPoints: 1,
    secondsPerPoint: 40,
    minSeconds: 40,
    maxSeconds: 180,
    exceptions: [
      'May be dropped when no reviewed mechanism claim exists; the film then stays shorter.',
      'May come before the event when the mechanism is needed to understand it.',
    ],
    never: ['Speculate about attribution (e.g. climate change) beyond what a source states.'],
  },
  {
    key: 'consequences',
    title: 'Consequences',
    purpose:
      'Impacts, open questions and what scientists expect next — uncertainty stated as such.',
    required: false,
    minPoints: 1,
    secondsPerPoint: 30,
    minSeconds: 30,
    maxSeconds: 150,
    exceptions: [
      'May be limited to open questions when impacts are not yet documented.',
      'Casualty figures only when confirmed and needed; never as a hook.',
    ],
    never: ['Turn an open question into a forecast.'],
  },
  {
    key: 'conclusion',
    title: 'Conclusion',
    purpose: 'One clear take-away that follows from the film; no new facts.',
    required: true,
    minPoints: 0,
    secondsPerPoint: 0,
    minSeconds: 15,
    maxSeconds: 45,
    exceptions: [],
    never: ['Introduce a fact not shown before.', 'Call to action unrelated to the topic.'],
  },
];

export const sectionTemplate = (key: ScriptSectionKey) =>
  SCRIPT_TEMPLATE.find((s) => s.key === key) as SectionTemplate;

export type SectionMaterial = Partial<Record<ScriptSectionKey, number>>;

export type PlannedSection = {
  key: ScriptSectionKey;
  title: string;
  points: number;
  included: boolean;
  seconds: number;
  words: number;
  /** Why the section is shorter than its maximum or dropped. */
  notes: string[];
};

export type StructureFormat = 'long_form' | 'short_form' | 'reject';

export type ScriptStructurePlan = {
  version: typeof SCRIPT_TEMPLATE_VERSION;
  sections: PlannedSection[];
  totalSeconds: number;
  totalWords: number;
  format: StructureFormat;
  /** Hard problems: the film cannot be made this way. */
  issues: string[];
  /** Advice; never a request to add material that does not exist. */
  warnings: string[];
};

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

/**
 * Plans section budgets from the material that exists. `material[key]` is the number of
 * usable points per section (114 assigns reviewed claims to sections). The result never
 * exceeds what the material carries: sections are capped at their maximum and the total is
 * not stretched towards 8 minutes.
 */
export function planScriptStructure(
  material: SectionMaterial,
  options: { wordsPerSecond?: number } = {},
): ScriptStructurePlan {
  const wps = options.wordsPerSecond ?? NARRATION_WORDS_PER_SECOND;
  const issues: string[] = [];
  const warnings: string[] = [];
  const sections: PlannedSection[] = SCRIPT_TEMPLATE.map((t) => {
    const points = Math.max(0, Math.floor(material[t.key] ?? 0));
    const notes: string[] = [];
    let included = true;
    let seconds = 0;
    if (points < t.minPoints) {
      if (t.required) {
        issues.push(`${t.title}: needs at least ${t.minPoints} usable point(s), has ${points}.`);
      } else {
        notes.push('Dropped: no reviewed material for this section (allowed exception).');
      }
      included = t.required;
    }
    if (included) {
      const carried = t.key === 'conclusion' ? t.minSeconds : points * t.secondsPerPoint;
      seconds = Math.min(t.maxSeconds, Math.max(t.minSeconds, carried));
      if (carried > t.maxSeconds) {
        notes.push(
          `Material carries ~${carried}s; capped at ${t.maxSeconds}s — choose the strongest points.`,
        );
      }
      if (carried < t.minSeconds && points > 0) {
        notes.push(`Short section: ${points} point(s) carry ~${carried}s.`);
      }
    }
    return {
      key: t.key,
      title: t.title,
      points,
      included,
      seconds: roundTo(seconds, 5),
      words: Math.round(roundTo(seconds, 5) * wps),
      notes,
    };
  });
  const totalSeconds = sections.reduce((s, x) => s + x.seconds, 0);
  const totalWords = sections.reduce((s, x) => s + x.words, 0);

  let format: StructureFormat;
  if (issues.length > 0 || totalSeconds < SHORT_FORM_MIN_SECONDS) {
    format = 'reject';
    if (issues.length === 0) {
      issues.push(
        `Material carries only ~${totalSeconds}s; below ${SHORT_FORM_MIN_SECONDS}s this is not a documentary.`,
      );
    }
  } else if (totalSeconds < LONG_FORM_MIN_SECONDS) {
    format = 'short_form';
    warnings.push(
      `Material carries ~${Math.round(totalSeconds / 6) / 10} min. Make a shorter film or wait for more reviewed material — do not pad to 8 minutes.`,
    );
  } else {
    format = 'long_form';
    if (totalSeconds > LONG_FORM_MAX_SECONDS) {
      warnings.push(
        `Material carries ~${Math.round(totalSeconds / 6) / 10} min; longer than 10 minutes needs a written reason.`,
      );
    }
  }
  if (!sections.find((s) => s.key === 'science')?.included) {
    warnings.push('No scientific background: the film explains what happened, not why.');
  }
  return {
    version: SCRIPT_TEMPLATE_VERSION,
    sections,
    totalSeconds,
    totalWords,
    format,
    issues,
    warnings,
  };
}
