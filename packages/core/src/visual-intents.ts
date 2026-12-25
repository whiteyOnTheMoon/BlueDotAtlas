/**
 * Roadmap 116: visual and animation intents per narration segment. Every segment gets a
 * visual task — what to show, the data and sources it needs, its tempo and fallback
 * variants (fallback hierarchy 051) — derived from the segment's text, its section, the
 * outline's visual options and the brief's visual ideas. A decorative text card is never the
 * default: it is only a last fallback.
 */
import type { OutlineV1 } from './outline.js';
import type { ResearchBrief } from './research-brief.js';
import { numbersIn, monthsIn } from './narration.js';
import type { ScriptDocumentV1, ScriptSegmentV1 } from './script-model.js';
import type { ScriptSectionKey } from './script-template.js';

export const VISUAL_INTENTS_SCHEMA = 'visual-intents.v1';
export const VISUAL_INTENTS_VERSION = 'visual-intents-116-v1';

type VisualKind = NonNullable<ScriptSegmentV1['visualIntent']>['kind'];
type AnimationKind = NonNullable<ScriptSegmentV1['animationIntent']>['kind'];
type Visual = NonNullable<ScriptSegmentV1['visualIntent']>;

/** Fallback chain per kind, in the spirit of 051 (same statement first, text card last). */
export const VISUAL_FALLBACKS: Record<VisualKind, VisualKind[]> = {
  footage: ['still', 'map', 'diagram', 'text_card'],
  still: ['footage', 'map', 'diagram', 'text_card'],
  map: ['still', 'chart', 'text_card'],
  chart: ['diagram', 'map', 'text_card'],
  diagram: ['chart', 'still', 'text_card'],
  timeline: ['chart', 'map', 'text_card'],
  text_card: [],
  brand: ['still'],
};

const ANIMATION_FOR: Record<VisualKind, AnimationKind> = {
  footage: 'none',
  still: 'ken_burns',
  map: 'map_flight',
  chart: 'chart_reveal',
  diagram: 'diagram_build',
  timeline: 'timeline_reveal',
  text_card: 'none',
  brand: 'none',
};

const TEMPO_FOR: Record<ScriptSectionKey, Visual['tempo']> = {
  hook: 'fast',
  context: 'calm',
  event: 'medium',
  science: 'calm',
  consequences: 'medium',
  conclusion: 'calm',
};

const PLACE =
  /\b(landfall|coast|island|region|ocean|sea|basin|track|path|near|across|over the|north|south|east|west|where)\b/i;
const MECHANISM =
  /\b(because|fuel\w*|evaporat\w*|condens\w*|heat|warm(?:er)? (?:water|air|ocean)|rising|mechanism|forms? when|driv\w*|energy)\b/i;
const TREND =
  /\b(since|decade|years|trend|average|record|compared|than|more often|rising|falling)\b/i;

type BriefLike = Pick<ResearchBrief, 'facts' | 'visualIdeas' | 'topic'>;

const OUTLINE_TYPE: Record<string, VisualKind> = {
  map: 'map',
  chart: 'chart',
  timeline: 'timeline',
  dataset: 'chart',
  footage: 'footage',
  diagram: 'diagram',
};

/** One intent for one segment; deterministic for the same input. */
export function deriveVisualIntent(
  segment: Pick<ScriptSegmentV1, 'text' | 'sourceRefs'>,
  section: ScriptSectionKey,
  context: { brief: BriefLike; outlineOptions?: OutlineV1['chapters'][number]['visualOptions'] },
): { visualIntent: Visual; animationIntent: { kind: AnimationKind; note: string } } {
  const claims = segment.sourceRefs.map((r) => r.claimId);
  const facts = context.brief.facts.filter((f) => claims.includes(f.claimId));
  const numbers = numbersIn(segment.text).filter((n) => n > 2);
  const dates = monthsIn(segment.text).length > 0;

  // 1. A visual option the outline planned for one of the cited claims wins.
  const planned = (context.outlineOptions ?? []).find(
    (o) => o.claimId !== null && claims.includes(o.claimId),
  );
  let kind: VisualKind;
  let subject: string;
  if (planned) {
    kind = OUTLINE_TYPE[planned.type] ?? 'footage';
    subject = planned.idea;
  } else if (section === 'science' || MECHANISM.test(segment.text)) {
    kind = 'diagram';
    subject = `How it works: ${segment.text}`;
  } else if (numbers.length && TREND.test(segment.text)) {
    kind = 'chart';
    subject = `Trend behind: ${segment.text}`;
  } else if (numbers.length && !dates) {
    kind = 'chart';
    subject = `The figure: ${segment.text}`;
  } else if (dates && section === 'event' && facts.length > 1) {
    kind = 'timeline';
    subject = `Sequence of events: ${segment.text}`;
  } else if (PLACE.test(segment.text) || section === 'context') {
    kind = 'map';
    subject = `Where: ${context.brief.topic.places.join(', ') || context.brief.topic.title}`;
  } else {
    const footage = context.brief.visualIdeas.find((v) => v.type === 'footage');
    kind = 'footage';
    subject = footage?.idea ?? `Imagery of ${context.brief.topic.title}`;
  }

  const dataNeeds = ['chart', 'timeline', 'map'].includes(kind)
    ? facts.flatMap((f) => (f.figure ? [`${f.figure} (${f.claimId})`] : [`${f.claimId}`]))
    : [];
  const variants = VISUAL_FALLBACKS[kind]
    .filter((k) => k !== 'text_card' || kind === 'text_card')
    .slice(0, 3)
    .map((k) => `${k}: ${subject}`.slice(0, 240));
  variants.push('text_card: last resort, one sentence (051)');
  return {
    visualIntent: {
      kind,
      subject: subject.slice(0, 240),
      dataNeeds: dataNeeds.slice(0, 8).map((d) => d.slice(0, 160)),
      sourceNeeds: claims.slice(0, 8),
      tempo: TEMPO_FOR[section],
      variants: variants.slice(0, 5),
    },
    animationIntent: {
      kind: ANIMATION_FOR[kind],
      note: kind === 'footage' ? 'Real motion; no added camera move' : '',
    },
  };
}

const GENERATED: readonly VisualKind[] = ['map', 'chart', 'diagram', 'timeline'];

/** Real footage of the topic for one scene: what the media search looks for (159). */
function footageIntent(
  segment: Pick<ScriptSegmentV1, 'text' | 'sourceRefs'>,
  section: ScriptSectionKey,
  brief: BriefLike,
) {
  const place = brief.topic.places[0];
  const subject = `${brief.topic.title}${place ? ` in ${place}` : ''}: ${segment.text}`;
  const variants = VISUAL_FALLBACKS.footage
    .filter((k) => k !== 'text_card')
    .slice(0, 3)
    .map((k) => `${k}: ${subject}`.slice(0, 240));
  variants.push('text_card: last resort, one sentence (051)');
  return {
    visualIntent: {
      kind: 'footage' as const,
      subject: subject.slice(0, 240),
      dataNeeds: [],
      sourceNeeds: segment.sourceRefs.map((r) => r.claimId).slice(0, 8),
      tempo: TEMPO_FOR[section],
      variants,
    },
    animationIntent: { kind: 'none' as const, note: 'Real motion; no added camera move' },
  };
}

/**
 * Roadmap 159: a film of real imagery. Renderer-built visuals (maps, charts, diagrams,
 * timelines) stay where they explain something — science scenes first — but take at most a
 * third of the scenes and never two scenes in a row; the other scenes look for footage.
 * Returns the derived kind per segment that is filled in (hand-set intents count as given).
 */
function balanceGenerated(
  script: ScriptDocumentV1,
  brief: BriefLike,
  outline: Pick<OutlineV1, 'chapters'> | null | undefined,
  options: { overwrite?: boolean },
) {
  const rows = script.sections.flatMap((section) => {
    const chapter = outline?.chapters.find(
      (c) => 's-' + c.id.replace(/^ch-/, '') === section.id || c.section === section.key,
    );
    return section.segments.map((seg) => {
      const given = seg.visualIntent && !options.overwrite ? seg.visualIntent.kind : null;
      const kind =
        given ??
        deriveVisualIntent(seg, section.key, {
          brief,
          ...(chapter ? { outlineOptions: chapter.visualOptions } : {}),
        }).visualIntent.kind;
      return { id: seg.id, section: section.key, kind, given: given !== null };
    });
  });
  const cap = Math.max(1, Math.floor(rows.length / 3));
  const keep = new Set<number>(
    rows.flatMap((r, i) => (r.given && GENERATED.includes(r.kind) ? [i] : [])),
  );
  const order = rows
    .map((r, i) => i)
    .filter((i) => !rows[i]!.given && GENERATED.includes(rows[i]!.kind))
    .sort(
      (a, b) =>
        Number(rows[b]!.section === 'science') - Number(rows[a]!.section === 'science') || a - b,
    );
  for (const i of order) {
    if (keep.size >= cap || keep.has(i - 1) || keep.has(i + 1)) continue;
    keep.add(i);
  }
  return new Map(
    rows.map((r, i) => [
      r.id,
      !r.given && GENERATED.includes(r.kind) && !keep.has(i) ? ('footage' as const) : r.kind,
    ]),
  );
}

/**
 * Fills missing intents. Intents set by hand are kept unless `overwrite` is true. Only the
 * sections whose direction changes go back to `needs_review` when they were approved.
 */
export function applyVisualIntents(
  script: ScriptDocumentV1,
  brief: BriefLike,
  outline?: Pick<OutlineV1, 'chapters'> | null,
  options: { overwrite?: boolean } = {},
): { script: ScriptDocumentV1; changedSegments: string[] } {
  const changed: string[] = [];
  const derivedKinds = balanceGenerated(script, brief, outline, options);
  const sections = script.sections.map((section) => {
    const chapter = outline?.chapters.find(
      (c) => 's-' + c.id.replace(/^ch-/, '') === section.id || c.section === section.key,
    );
    let touched = false;
    const segments = section.segments.map((seg) => {
      if (seg.visualIntent && !options.overwrite) return seg;
      let derived = deriveVisualIntent(seg, section.key, {
        brief,
        ...(chapter ? { outlineOptions: chapter.visualOptions } : {}),
      });
      if (derivedKinds.get(seg.id) === 'footage' && derived.visualIntent.kind !== 'footage')
        derived = footageIntent(seg, section.key, brief);
      if (JSON.stringify(derived.visualIntent) === JSON.stringify(seg.visualIntent)) return seg;
      touched = true;
      changed.push(seg.id);
      return { ...seg, ...derived };
    });
    return touched && section.status === 'approved'
      ? { ...section, status: 'needs_review' as const, segments }
      : { ...section, segments };
  });
  return { script: { ...script, sections }, changedSegments: changed };
}

export type VisualLintFinding = {
  segmentId: string | null;
  severity: 'issue' | 'warning';
  code: 'no_visual' | 'text_card_default' | 'monotony' | 'figure_without_data' | 'no_variant';
  message: string;
};

/** Every scene has a visual task; text cards are no default; some variety; data for charts. */
export function lintVisualIntents(script: ScriptDocumentV1) {
  const findings: VisualLintFinding[] = [];
  const all = script.sections.flatMap((s) => s.segments);
  let run = 0;
  let last: string | null = null;
  for (const seg of all) {
    const v = seg.visualIntent;
    if (!v) {
      findings.push({
        segmentId: seg.id,
        severity: 'issue',
        code: 'no_visual',
        message: 'This segment has no visual task.',
      });
      last = null;
      run = 0;
      continue;
    }
    if (v.kind === 'text_card')
      findings.push({
        segmentId: seg.id,
        severity: 'issue',
        code: 'text_card_default',
        message:
          'A decorative text card is not a default visual; choose imagery, a map or a graphic.',
      });
    if (['chart', 'timeline'].includes(v.kind) && v.dataNeeds.length === 0)
      findings.push({
        segmentId: seg.id,
        severity: 'warning',
        code: 'figure_without_data',
        message: 'A chart needs data with a source.',
      });
    if (v.variants.length === 0)
      findings.push({
        segmentId: seg.id,
        severity: 'warning',
        code: 'no_variant',
        message: 'No fallback if the first choice has no cleared asset.',
      });
    run = v.kind === last ? run + 1 : 1;
    last = v.kind;
    if (run === 4)
      findings.push({
        segmentId: seg.id,
        severity: 'warning',
        code: 'monotony',
        message: `Four ${v.kind} visuals in a row; vary the picture.`,
      });
  }
  const kinds = new Set(all.flatMap((s) => (s.visualIntent ? [s.visualIntent.kind] : [])));
  return {
    ok: !findings.some((f) => f.severity === 'issue'),
    findings,
    kinds: [...kinds],
  };
}

/** `visual-intents.v1` export: one row per segment, for the media search (M08) and renderer. */
export function visualIntentsReport(script: ScriptDocumentV1) {
  return {
    schema: VISUAL_INTENTS_SCHEMA,
    version: VISUAL_INTENTS_VERSION,
    projectId: script.projectId,
    segments: script.sections.flatMap((s) =>
      s.segments.map((g) => ({
        sectionId: s.id,
        section: s.key,
        segmentId: g.id,
        expectedDurationSeconds: g.expectedDurationSeconds,
        visualIntent: g.visualIntent,
        animationIntent: g.animationIntent,
      })),
    ),
    lint: lintVisualIntents(script),
  };
}
