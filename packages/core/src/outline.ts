/**
 * Roadmap 114: story outline (`outline.v1`) between research brief (093) and script (115).
 * Each chapter has a section of the template (111), a purpose, a thesis, the claims it rests
 * on and visual possibilities. An outline is drafted (deterministically or by the LLM),
 * edited by hand and checked against the frozen snapshot: every chapter needs a purpose and,
 * except the conclusion, at least one claim that exists in that snapshot.
 */
import { z } from 'zod';
import type { ResearchBrief } from './research-brief.js';
import {
  planScriptStructure,
  SCRIPT_SECTIONS,
  SCRIPT_TEMPLATE,
  SCRIPT_TEMPLATE_VERSION,
  sectionTemplate,
  type ScriptSectionKey,
} from './script-template.js';

export const OUTLINE_SCHEMA = 'outline.v1';
export const OUTLINE_DRAFT_VERSION = 'outline-114-v1';

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, 'invalid id');
const sha256 = z.string().regex(/^[a-f0-9]{64}$/, 'sha256 must be 64 lowercase hex characters');
const text = (max: number) => z.string().trim().min(1).max(max);

export const outlineVisualTypes = [
  'map',
  'chart',
  'timeline',
  'dataset',
  'footage',
  'diagram',
] as const;

export const OutlineChapter = z.strictObject({
  id,
  section: z.enum(SCRIPT_SECTIONS),
  title: text(120),
  /** Why the chapter exists for the viewer. */
  purpose: text(300),
  /** The one statement the chapter makes. */
  thesis: text(400),
  claimIds: z.array(text(80)).max(12).default([]),
  keyPoints: z.array(text(300)).max(8).default([]),
  visualOptions: z
    .array(
      z.strictObject({
        type: z.enum(outlineVisualTypes),
        idea: text(240),
        claimId: text(80).nullable().default(null),
      }),
    )
    .max(6)
    .default([]),
});

export const OutlineDocument = z.strictObject({
  schema: z.literal(OUTLINE_SCHEMA),
  projectId: z.string().uuid(),
  title: text(160),
  basedOn: z.strictObject({ snapshotVersion: z.number().int().positive(), snapshotHash: sha256 }),
  templateVersion: z.string().min(1).max(60),
  chapters: z.array(OutlineChapter).min(1).max(12),
});

export type OutlineV1 = z.infer<typeof OutlineDocument>;
export type OutlineChapterV1 = z.infer<typeof OutlineChapter>;

export type OutlineIssue = { chapterId: string | null; code: string; message: string };

export type OutlineCheck = {
  ok: boolean;
  /** Blocking problems: the outline cannot become a script. */
  issues: OutlineIssue[];
  warnings: OutlineIssue[];
  plan: ReturnType<typeof planScriptStructure>;
};

type BriefLike = Pick<ResearchBrief, 'facts' | 'uncertainties'>;

const SECTION_ORDER = new Map(SCRIPT_SECTIONS.map((s, i) => [s, i]));

/**
 * Checks an outline against the brief of its snapshot. Blocking: a chapter without purpose
 * or (except the conclusion) without a claim, claims that are not usable in the brief,
 * missing required sections, and material too thin for a film (111).
 */
export function checkOutline(outline: OutlineV1, brief: BriefLike): OutlineCheck {
  const issues: OutlineIssue[] = [];
  const warnings: OutlineIssue[] = [];
  const facts = new Set(brief.facts.map((f) => f.claimId));
  const open = new Set(brief.uncertainties.flatMap((u) => (u.claimId ? [u.claimId] : [])));
  const seenIds = new Set<string>();
  const used = new Map<string, string>();

  outline.chapters.forEach((ch) => {
    if (seenIds.has(ch.id))
      issues.push({ chapterId: ch.id, code: 'duplicate_id', message: 'Chapter id is used twice.' });
    seenIds.add(ch.id);
    if (ch.section !== 'conclusion' && ch.claimIds.length === 0)
      issues.push({
        chapterId: ch.id,
        code: 'no_claim',
        message: `"${ch.title}" rests on no claim from the brief.`,
      });
    for (const c of ch.claimIds) {
      if (!facts.has(c) && !open.has(c))
        issues.push({
          chapterId: ch.id,
          code: 'unknown_claim',
          message: `Claim ${c} is not a usable fact or open question of this snapshot.`,
        });
      else if (!facts.has(c) && ch.section !== 'consequences')
        warnings.push({
          chapterId: ch.id,
          code: 'uncertain_claim',
          message: `Claim ${c} is an open question; say so in the narration.`,
        });
      if (used.has(c) && used.get(c) !== ch.id)
        warnings.push({
          chapterId: ch.id,
          code: 'claim_repeated',
          message: `Claim ${c} is already used in another chapter; avoid repeating it.`,
        });
      used.set(c, used.get(c) ?? ch.id);
    }
    if (
      ch.section === 'conclusion' &&
      ch.claimIds.some((c) => !used.has(c) || used.get(c) === ch.id)
    )
      warnings.push({
        chapterId: ch.id,
        code: 'conclusion_new_fact',
        message: 'The conclusion should not introduce a claim that no earlier chapter used.',
      });
  });

  for (const t of SCRIPT_TEMPLATE)
    if (t.required && !outline.chapters.some((c) => c.section === t.key))
      issues.push({
        chapterId: null,
        code: 'missing_section',
        message: `The outline has no ${t.title.toLowerCase()} chapter.`,
      });

  // Order follows the template; science before the event is an allowed exception.
  let last = -1;
  for (const ch of outline.chapters) {
    const pos = SECTION_ORDER.get(ch.section)!;
    const allowed = ch.section === 'science' && last <= SECTION_ORDER.get('event')!;
    if (pos < last && !allowed)
      warnings.push({
        chapterId: ch.id,
        code: 'order',
        message: `"${ch.title}" breaks the usual order (${sectionTemplate(ch.section).title}).`,
      });
    last = Math.max(last, pos);
  }

  const material: Partial<Record<ScriptSectionKey, number>> = {};
  for (const ch of outline.chapters)
    material[ch.section] = (material[ch.section] ?? 0) + Math.max(ch.claimIds.length, 1);
  const plan = planScriptStructure(material);
  if (plan.format === 'reject')
    for (const message of plan.issues) issues.push({ chapterId: null, code: 'too_thin', message });
  for (const message of plan.warnings) warnings.push({ chapterId: null, code: 'length', message });

  const unused = brief.facts.filter((f) => f.keyFigure && !used.has(f.claimId));
  for (const f of unused)
    warnings.push({
      chapterId: null,
      code: 'key_fact_unused',
      message: `Key figure ${f.claimId} is not used in any chapter.`,
    });

  return { ok: issues.length === 0, issues, warnings, plan };
}

const MECHANISM =
  /\b(because|caus(?:e|ed|es)|driv(?:e|en|es)|fuel(?:led|s)?|warm(?:er)? (?:water|ocean)|heat|evaporat\w*|mechanism|due to|forms? when|feeds?|leads? to|results? in)\b/i;

/**
 * Deterministic draft without any model: assigns brief facts to sections by the brief's
 * dramaturgy (093) and a simple mechanism keyword rule. A starting point for manual editing
 * and the fallback when no LLM is configured.
 */
export function draftOutlineFromBrief(input: {
  projectId: string;
  title: string;
  basedOn: { snapshotVersion: number; snapshotHash: string };
  brief: Omit<ResearchBrief, 'generatedAt'>;
}): OutlineV1 {
  const { brief } = input;
  const beat = (b: string) => brief.dramaturgy.find((d) => d.beat === b)?.claimIds ?? [];
  const hook = beat('hook').slice(0, 1);
  const taken = new Set(hook);
  const take = (ids: string[]) => ids.filter((c) => !taken.has(c) && (taken.add(c), true));
  const factIds = brief.facts.map((f) => f.claimId);
  // 139 (DEC-180): background facts (kind context) explain — mechanisms go to the science
  // chapter, the rest to the context chapter; news facts carry the event.
  const background = brief.facts.filter((f) => f.kind === 'context').map((f) => f.claimId);
  const science = take(
    brief.facts.filter((f) => MECHANISM.test(f.statement)).map((f) => f.claimId),
  ).slice(0, 8);
  const event = take(
    beat('evidence').length ? beat('evidence') : factIds.filter((c) => !background.includes(c)),
  ).slice(0, 8);
  const context = [...take(background).slice(0, 8), ...take(factIds).slice(0, 3)].slice(0, 8);
  const consequences = take([...beat('uncertainty'), ...beat('outlook')]).slice(0, 4);
  const statement = (c: string) =>
    brief.facts.find((f) => f.claimId === c)?.statement ??
    brief.uncertainties.find((u) => u.claimId === c)?.text ??
    c;
  const visuals = (ids: string[]) =>
    brief.visualIdeas
      .filter((v) => v.claimId === null || ids.includes(v.claimId))
      .slice(0, 3)
      .map((v) => ({ type: v.type, idea: v.idea, claimId: v.claimId }));

  const chapters: OutlineChapterV1[] = [];
  const add = (section: ScriptSectionKey, ids: string[], title: string, thesis: string) => {
    if (section !== 'conclusion' && ids.length === 0) return;
    chapters.push({
      id: `ch-${section}`,
      section,
      title,
      purpose: sectionTemplate(section).purpose,
      thesis: thesis.slice(0, 400),
      claimIds: ids,
      keyPoints: ids.map((c) => statement(c).slice(0, 300)).slice(0, 8),
      visualOptions: visuals(ids),
    });
  };
  add('hook', hook, 'Hook', hook[0] ? statement(hook[0]) : brief.situation);
  add('context', context.length ? context : hook, 'Context', brief.situation || brief.topic.title);
  add('event', event, 'What happened', `What happened: ${brief.topic.title}.`);
  add('science', science, 'Why it happened', 'The mechanism behind the event.');
  add('consequences', consequences, 'What it means', 'Consequences and open questions.');
  add('conclusion', [], 'Take-away', 'One clear take-away from the evidence shown.');
  return {
    schema: OUTLINE_SCHEMA,
    projectId: input.projectId,
    title: input.title.slice(0, 160),
    basedOn: input.basedOn,
    templateVersion: SCRIPT_TEMPLATE_VERSION,
    chapters,
  };
}

/** Prompt text for an LLM outline (113 stores it with its version and hash). */
export const OUTLINE_PROMPT = {
  id: 'script.outline',
  version: '1.1',
  system: [
    'You plan English documentary films for blueDotAtlas about Earth science events.',
    'Write an outline, not a script. Use ONLY the facts and open questions given as input, each by its claimId.',
    'Never add numbers, dates, places or causes that are not in the input. Open questions stay open.',
    'Sections, in this order: hook, context, event, science (optional), consequences (optional), conclusion.',
    'Every chapter has a purpose for the viewer and one thesis. Every chapter except the conclusion lists the claimIds it rests on.',
    'Facts with "background": true are general knowledge from explainer pages: use them in the context and science chapters to explain what the phenomenon is, how it works and why the event matters. A section may have more than one chapter.',
    'If the material is thin, plan fewer chapters; never pad towards a target length.',
    'Answer with JSON only: {"title": string, "chapters": [{"id", "section", "title", "purpose", "thesis", "claimIds", "keyPoints", "visualOptions": [{"type": "map|chart|timeline|dataset|footage|diagram", "idea", "claimId"}]}]}.',
  ].join('\n'),
  user: 'Topic: {{topic}}\n\nSituation: {{situation}}\n\nFacts (usable):\n{{facts}}\n\nOpen questions:\n{{uncertainties}}\n\nVisual ideas:\n{{visualIdeas}}',
  temperature: 0.3,
  maxOutputTokens: 4096,
  thinkingBudget: 1024,
  json: true,
} as const;

/** The data the outline prompt receives — only what the frozen brief contains. */
export function outlinePromptInput(brief: Omit<ResearchBrief, 'generatedAt'>) {
  return {
    topic: brief.topic.title,
    situation: brief.situation,
    facts: brief.facts.map((f) => ({
      claimId: f.claimId,
      statement: f.statement,
      figure: f.figure,
      when: f.when,
      verdict: f.verdict,
      caveats: f.caveats,
      background: f.kind === 'context',
    })),
    uncertainties: brief.uncertainties,
    visualIdeas: brief.visualIdeas,
  };
}

/** Parses a model answer into an outline; anything malformed is rejected, never repaired. */
export function outlineFromModel(
  raw: string,
  frame: Pick<OutlineV1, 'projectId' | 'basedOn'> & { fallbackTitle: string },
): { ok: true; outline: OutlineV1 } | { ok: false; errors: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return { ok: false, errors: ['The model answer is not JSON.'] };
  }
  const body = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const parsed = OutlineDocument.safeParse({
    schema: OUTLINE_SCHEMA,
    projectId: frame.projectId,
    basedOn: frame.basedOn,
    templateVersion: SCRIPT_TEMPLATE_VERSION,
    title: typeof body.title === 'string' && body.title.trim() ? body.title : frame.fallbackTitle,
    chapters: body.chapters,
  });
  if (!parsed.success)
    return {
      ok: false,
      errors: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  return { ok: true, outline: parsed.data };
}

export function validateOutlineDocument(input: unknown) {
  const parsed = OutlineDocument.safeParse(input);
  return parsed.success
    ? ({ ok: true, outline: parsed.data } as const)
    : ({
        ok: false,
        errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(document)'}: ${i.message}`),
      } as const);
}
