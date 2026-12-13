/**
 * Roadmap 112: script and scene model (`script.v1`). A script version links sections,
 * narration segments, visual and animation intents, source references and expected
 * durations. Text and direction are strictly separate: narration is plain spoken text,
 * direction lives only in the intents. The renderer reads this data, so editing text never
 * touches render code.
 */
import { z } from 'zod';
import { SCRIPT_SECTIONS, NARRATION_WORDS_PER_SECOND } from './script-template.js';

export const SCRIPT_SCHEMA = 'script.v1';

const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, 'ids start with a letter; letters, digits, _ and - only');
const sha256 = z.string().regex(/^[a-f0-9]{64}$/, 'sha256 must be 64 lowercase hex characters');
const seconds = z.number().nonnegative().max(3600);

/** Direction leaking into narration: stage brackets, shot words, markup. */
const DIRECTION_IN_TEXT =
  /\[[^\]]*\]|\{[^}]*\}|<[^>]+>|\b(?:cut to|fade (?:in|out|to)|b-roll|on screen|on-screen|voice[- ]over|v\.o\.|sfx|zoom (?:in|out))\b|^\s*(?:visual|shot|scene|graphic|animation|music)\s*:/im;

export const sectionStatuses = ['draft', 'approved', 'needs_review'] as const;
export const sourceRefKinds = ['fact', 'uncertainty', 'context'] as const;

export const visualKinds = [
  'footage',
  'still',
  'map',
  'chart',
  'diagram',
  'timeline',
  'text_card',
  'brand',
] as const;
export const visualTempos = ['calm', 'medium', 'fast'] as const;
export const animationIntentKinds = [
  'none',
  'push_in',
  'pull_out',
  'pan',
  'ken_burns',
  'diagram_build',
  'map_flight',
  'chart_reveal',
  'timeline_reveal',
] as const;

export const ScriptSourceRef = z.strictObject({
  claimId: z.string().min(1).max(80),
  kind: z.enum(sourceRefKinds),
});

export const VisualIntent = z.strictObject({
  kind: z.enum(visualKinds),
  /** What the picture shows, e.g. "GOES-19 loop of Polo before landfall". */
  subject: z.string().min(1).max(240),
  /** Data the visual needs (dataset names, series). */
  dataNeeds: z.array(z.string().min(1).max(160)).max(8).default([]),
  /** Claims whose sources the visual has to credit or show. */
  sourceNeeds: z.array(z.string().min(1).max(80)).max(8).default([]),
  tempo: z.enum(visualTempos).default('medium'),
  /** Fallback ideas when the first choice has no cleared asset (051). */
  variants: z.array(z.string().min(1).max(240)).max(5).default([]),
});

export const AnimationIntent = z.strictObject({
  kind: z.enum(animationIntentKinds),
  note: z.string().max(240).default(''),
});

export const ScriptNarrationSegment = z
  .strictObject({
    id,
    /** Spoken English text only; no direction. */
    text: z.string().trim().min(1).max(600),
    sourceRefs: z.array(ScriptSourceRef).max(12).default([]),
    expectedDurationSeconds: seconds,
    visualIntent: VisualIntent.nullable().default(null),
    animationIntent: AnimationIntent.nullable().default(null),
  })
  .superRefine((s, ctx) => {
    if (DIRECTION_IN_TEXT.test(s.text)) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'narration contains direction; put it into visualIntent or animationIntent',
      });
    }
  });

export const ScriptSection = z.strictObject({
  id,
  key: z.enum(SCRIPT_SECTIONS),
  title: z.string().trim().min(1).max(120),
  /** Chapter thesis from the outline (114). */
  thesis: z.string().max(400).default(''),
  status: z.enum(sectionStatuses).default('draft'),
  segments: z.array(ScriptNarrationSegment).min(1, 'a section needs at least one segment'),
});

export const ScriptDocument = z
  .strictObject({
    schema: z.literal(SCRIPT_SCHEMA),
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    language: z.literal('en'),
    /** Topic snapshot this script was written from (095). */
    basedOn: z.strictObject({
      snapshotVersion: z.number().int().positive(),
      snapshotHash: sha256,
    }),
    templateVersion: z.string().min(1).max(60),
    wordsPerSecond: z.number().positive().max(5).default(NARRATION_WORDS_PER_SECOND),
    sections: z.array(ScriptSection).min(1, 'a script needs at least one section'),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    doc.sections.forEach((section, si) => {
      if (seen.has(section.id)) {
        ctx.addIssue({ code: 'custom', path: ['sections', si, 'id'], message: 'duplicate id' });
      }
      seen.add(section.id);
      section.segments.forEach((segment, gi) => {
        if (seen.has(segment.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['sections', si, 'segments', gi, 'id'],
            message: 'duplicate id',
          });
        }
        seen.add(segment.id);
      });
    });
  });

export type ScriptDocumentV1 = z.infer<typeof ScriptDocument>;
export type ScriptSectionV1 = z.infer<typeof ScriptSection>;
export type ScriptSegmentV1 = z.infer<typeof ScriptNarrationSegment>;

export type ScriptValidationResult =
  { ok: true; document: ScriptDocumentV1 } | { ok: false; errors: string[] };

export function validateScriptDocument(input: unknown): ScriptValidationResult {
  const parsed = ScriptDocument.safeParse(input);
  if (parsed.success) return { ok: true, document: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.map(
      (i) => (i.path.length ? i.path.join('.') : '(document)') + ': ' + i.message,
    ),
  };
}

export function scriptDocumentJsonSchema() {
  return z.toJSONSchema(ScriptDocument, { io: 'input', unrepresentable: 'any' });
}

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Expected duration from word count and pace (117 refines this with pauses). */
export const segmentSeconds = (text: string, wordsPerSecond = NARRATION_WORDS_PER_SECOND) =>
  Math.round((wordCount(text) / wordsPerSecond) * 10) / 10;

export const sectionSeconds = (section: ScriptSectionV1) =>
  Math.round(section.segments.reduce((s, g) => s + g.expectedDurationSeconds, 0) * 10) / 10;

export const scriptSeconds = (doc: ScriptDocumentV1) =>
  Math.round(doc.sections.reduce((s, x) => s + sectionSeconds(x), 0) * 10) / 10;

/** Narration only, in order — what the voice reads (M10). */
export const narrationText = (doc: ScriptDocumentV1) =>
  doc.sections.map((s) => s.segments.map((g) => g.text).join(' ')).join('\n\n');

export class ScriptEditError extends Error {
  constructor(
    readonly code: 'segment_not_found' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Edits the text of one segment. Only that segment and the status of its own section change
 * (an approved section goes back to `needs_review`); every other section, including approved
 * ones, stays exactly as it was. Direction (intents) is untouched.
 */
export function editSegmentText(
  doc: ScriptDocumentV1,
  segmentId: string,
  text: string,
): ScriptDocumentV1 {
  let found = false;
  const sections = doc.sections.map((section) => {
    if (!section.segments.some((g) => g.id === segmentId)) return section;
    found = true;
    return {
      ...section,
      status: section.status === 'draft' ? section.status : ('needs_review' as const),
      segments: section.segments.map((g) =>
        g.id === segmentId
          ? { ...g, text, expectedDurationSeconds: segmentSeconds(text, doc.wordsPerSecond) }
          : g,
      ),
    };
  });
  if (!found) throw new ScriptEditError('segment_not_found', `No segment ${segmentId}.`);
  const result = validateScriptDocument({ ...doc, sections });
  if (!result.ok) throw new ScriptEditError('invalid', result.errors.join('; '));
  return result.document;
}

export type ScriptDiff = {
  changedSegments: string[];
  addedSegments: string[];
  removedSegments: string[];
  /** Sections whose text or direction changed. */
  changedSections: string[];
};

const segmentKey = (g: ScriptSegmentV1) =>
  JSON.stringify([g.text, g.sourceRefs, g.visualIntent, g.animationIntent]);

export function diffScripts(before: ScriptDocumentV1, after: ScriptDocumentV1): ScriptDiff {
  const map = (doc: ScriptDocumentV1) => {
    const m = new Map<string, { section: string; key: string }>();
    for (const s of doc.sections)
      for (const g of s.segments) m.set(g.id, { section: s.id, key: segmentKey(g) });
    return m;
  };
  const a = map(before);
  const b = map(after);
  const changedSegments: string[] = [];
  const addedSegments: string[] = [];
  const removedSegments: string[] = [];
  const sections = new Set<string>();
  for (const [segId, x] of b) {
    const old = a.get(segId);
    if (!old) {
      addedSegments.push(segId);
      sections.add(x.section);
    } else if (old.key !== x.key || old.section !== x.section) {
      changedSegments.push(segId);
      sections.add(x.section);
    }
  }
  for (const [segId, x] of a) {
    if (!b.has(segId)) {
      removedSegments.push(segId);
      sections.add(x.section);
    }
  }
  return { changedSegments, addedSegments, removedSegments, changedSections: [...sections] };
}
