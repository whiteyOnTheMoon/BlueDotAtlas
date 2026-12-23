/**
 * Roadmap 115: evidence-bound narration. The script draft is written only from the checked
 * outline (114) and the facts of the frozen brief. A deterministic check then compares every
 * segment with the claims it cites: numbers and dates that are not in those claims, claims
 * that are not in the brief, open questions stated as facts, unsourced factual sentences and
 * exaggeration are flagged, and the section goes to "needs_review" for revision.
 */
import type { OutlineV1 } from './outline.js';
import type { ResearchBrief } from './research-brief.js';
import {
  segmentSeconds,
  validateScriptDocument,
  type ScriptDocumentV1,
  type ScriptSectionV1,
} from './script-model.js';
import {
  NARRATION_WORDS_PER_SECOND,
  planScriptStructure,
  SCRIPT_TEMPLATE_VERSION,
  type ScriptSectionKey,
} from './script-template.js';

export const NARRATION_CHECK_VERSION = 'narration-115-v1';

type BriefLike = Pick<ResearchBrief, 'facts' | 'uncertainties'>;

const SMALL: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALE: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
/** Words that are numbers in speech but carry no fact on their own ("one of many storms"). */
const HARMLESS = new Set([0, 1, 2]);

/** All numbers in a text: digits (1,200 · 3.5 · 30% · 2nd) and spelled-out English numbers. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(
    /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:st|nd|rd|th)?\b/g,
  )) {
    out.push(Number(m[1]!.replace(/,/g, '') + (m[2] ? '.' + m[2] : '')));
  }
  const words = text.toLowerCase().split(/[^a-z-]+/);
  let current = 0;
  let total = 0;
  let inNumber = false;
  const flush = () => {
    if (inNumber) out.push(total + current);
    current = 0;
    total = 0;
    inNumber = false;
  };
  for (const raw of words) {
    const parts = raw.split('-').filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.every((p) => p in SMALL)) {
      current += parts.reduce((s, p) => s + SMALL[p]!, 0);
      inNumber = true;
    } else if (parts.length === 1 && parts[0]! in SCALE && inNumber) {
      const scale = SCALE[parts[0]!]!;
      if (scale === 100) current *= 100;
      else {
        total += current * scale;
        current = 0;
      }
    } else if (raw === 'and' && inNumber) {
      continue;
    } else flush();
  }
  flush();
  return out;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** Month names used as dates ("in May", "on 2 May"); "may" as a verb is ignored. */
export function monthsIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b([A-Z][a-z]+)\b/g)) {
    const w = m[1]!.toLowerCase();
    if (MONTHS.includes(w)) found.add(w);
  }
  return [...found];
}

const HEDGE =
  /\b(may|might|could|not (?:yet )?(?:known|clear|confirmed|explained|understood|guaranteed)|unclear|unexplained|uncertain|unknown|estimated?|preliminary|early (?:estimates|reports)|it is (?:not )?(?:yet )?too early|scientists (?:are )?(?:still )?(?:debat|stud|investigat)\w*|open question|remains? to be seen|according to)\b/i;
const EXAGGERATION =
  /\b(unprecedented|apocalyptic|catastroph\w*|cataclysm\w*|never (?:before|seen)|worst ever|of all time|biggest ever|monster|terrifying|shocking|devastat\w*|mind-blowing|insane|record[- ]breaking|historic)\b/i;
const FACTUAL =
  /\b(?:is|was|were|are|has|had|have|reached|rose|fell|grew|dropped|hit|killed|caused|measured|recorded|formed|made landfall|struck|exceeded)\b/i;

export type NarrationFinding = {
  segmentId: string;
  sectionId: string;
  severity: 'issue' | 'warning';
  code:
    | 'unknown_claim'
    | 'claim_not_in_outline'
    | 'unsupported_number'
    | 'number_from_other_claim'
    | 'unsupported_month'
    | 'unsourced_fact'
    | 'uncertainty_not_marked'
    | 'exaggeration';
  message: string;
};

export type NarrationCheck = {
  version: typeof NARRATION_CHECK_VERSION;
  ok: boolean;
  findings: NarrationFinding[];
  /** Sections with at least one issue: they need a revision. */
  sectionsToRevise: string[];
};

const claimText = (brief: BriefLike, id: string) => {
  const f = brief.facts.find((x) => x.claimId === id);
  if (f) return [f.statement, f.figure ?? '', f.when, ...f.caveats].join(' ');
  return brief.uncertainties.find((u) => u.claimId === id)?.text ?? null;
};

/**
 * Checks every segment against the claims it cites. Numbers ≥ 3 and month names must occur in
 * a cited claim; a number found only in another claim of the brief is a misattribution
 * (warning), one found nowhere is invented (issue). The conclusion may restate without new
 * numbers; brand-neutral sentences without numbers need no source.
 */
export function checkNarration(
  script: ScriptDocumentV1,
  brief: BriefLike,
  outline?: Pick<OutlineV1, 'chapters'> | null,
): NarrationCheck {
  const findings: NarrationFinding[] = [];
  const known = new Set([
    ...brief.facts.map((f) => f.claimId),
    ...brief.uncertainties.flatMap((u) => (u.claimId ? [u.claimId] : [])),
  ]);
  const uncertain = new Set(brief.uncertainties.flatMap((u) => (u.claimId ? [u.claimId] : [])));
  const allClaims = [...known].map((id) => claimText(brief, id) ?? '');
  const allNumbers = new Set(allClaims.flatMap(numbersIn));
  const allMonths = new Set(allClaims.flatMap(monthsIn));
  const outlineClaims = outline ? new Set(outline.chapters.flatMap((c) => c.claimIds)) : null;

  for (const section of script.sections) {
    for (const seg of section.segments) {
      const add = (
        severity: NarrationFinding['severity'],
        code: NarrationFinding['code'],
        message: string,
      ) => findings.push({ segmentId: seg.id, sectionId: section.id, severity, code, message });
      const cited = seg.sourceRefs.map((r) => r.claimId);
      for (const c of cited) {
        if (!known.has(c)) add('issue', 'unknown_claim', `Cites ${c}, which is not in the brief.`);
        else if (outlineClaims && !outlineClaims.has(c))
          add('warning', 'claim_not_in_outline', `Cites ${c}, which the outline does not plan.`);
      }
      const citedText = cited.map((c) => claimText(brief, c) ?? '').join(' ');
      const citedNumbers = new Set(numbersIn(citedText));
      const citedMonths = new Set(monthsIn(citedText));
      for (const n of numbersIn(seg.text)) {
        if (HARMLESS.has(n) || citedNumbers.has(n)) continue;
        if (allNumbers.has(n))
          add(
            'warning',
            'number_from_other_claim',
            `${n} is in the brief, but not in the cited claims.`,
          );
        else add('issue', 'unsupported_number', `${n} is not in any claim of the brief.`);
      }
      for (const m of monthsIn(seg.text)) {
        if (citedMonths.has(m)) continue;
        if (allMonths.has(m))
          add(
            'warning',
            'number_from_other_claim',
            `The month ${m} is in the brief, but not in the cited claims.`,
          );
        else add('issue', 'unsupported_month', `The month ${m} is not in any claim of the brief.`);
      }
      if (cited.length === 0 && section.key !== 'conclusion') {
        const n = numbersIn(seg.text).filter((x) => !HARMLESS.has(x));
        if (n.length || monthsIn(seg.text).length)
          add('issue', 'unsourced_fact', 'States a number or date without citing a claim.');
        else if (FACTUAL.test(seg.text))
          add('warning', 'unsourced_fact', 'Reads like a factual statement but cites no claim.');
      }
      if (cited.some((c) => uncertain.has(c)) && !HEDGE.test(seg.text))
        add('issue', 'uncertainty_not_marked', 'Uses an open question as if it were settled.');
      const hype = seg.text.match(EXAGGERATION)?.[0];
      if (hype && !citedText.toLowerCase().includes(hype.toLowerCase()))
        add('warning', 'exaggeration', `"${hype}" is stronger than the cited claims.`);
    }
  }
  const sectionsToRevise = [
    ...new Set(findings.filter((f) => f.severity === 'issue').map((f) => f.sectionId)),
  ];
  return {
    version: NARRATION_CHECK_VERSION,
    ok: sectionsToRevise.length === 0,
    findings,
    sectionsToRevise,
  };
}

/** Sections with issues go to needs_review; all others keep their status. */
export function markForRevision(script: ScriptDocumentV1, check: NarrationCheck): ScriptDocumentV1 {
  const revise = new Set(check.sectionsToRevise);
  return {
    ...script,
    sections: script.sections.map((s) =>
      revise.has(s.id) ? { ...s, status: 'needs_review' as const } : s,
    ),
  };
}

/**
 * Words each chapter should carry (139, DEC-179): the section budgets of the template (111),
 * computed from the reviewed points the outline assigns, split among the chapters of a
 * section by their points. The film gets as long as its material carries, never longer: the
 * budget asks for explanation of the facts, not for more facts.
 */
export function chapterBudgets(
  outline: Pick<OutlineV1, 'chapters'>,
  options: { wordsPerSecond?: number } = {},
): Record<string, { seconds: number; words: number }> {
  const wps = options.wordsPerSecond ?? NARRATION_WORDS_PER_SECOND;
  const points = (c: OutlineV1['chapters'][number]) => Math.max(c.claimIds.length, 1);
  const material: Partial<Record<ScriptSectionKey, number>> = {};
  for (const c of outline.chapters) material[c.section] = (material[c.section] ?? 0) + points(c);
  const plan = planScriptStructure(material, { wordsPerSecond: wps });
  const out: Record<string, { seconds: number; words: number }> = {};
  for (const c of outline.chapters) {
    const section = plan.sections.find((x) => x.key === c.section);
    const share = points(c) / (material[c.section] ?? 1);
    const seconds = Math.round((section?.seconds ?? 0) * share);
    out[c.id] = { seconds, words: Math.round(seconds * wps) };
  }
  return out;
}

/** Below this share of its budget a chapter counts as too short and can be expanded. */
export const CHAPTER_MIN_SHARE = 0.75;

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Chapters (by section id `s-…`) whose narration stays well below their word budget. */
export function shortSections(
  script: Pick<ScriptDocumentV1, 'sections'>,
  outline: Pick<OutlineV1, 'chapters'>,
) {
  const budgets = chapterBudgets(outline);
  return outline.chapters.flatMap((c) => {
    const id = 's-' + c.id.replace(/^ch-/, '');
    const section = script.sections.find((s) => s.id === id);
    const target = budgets[c.id]?.words ?? 0;
    if (!section || target === 0) return [];
    const words = section.segments.reduce((n, g) => n + wordCount(g.text), 0);
    return words < target * CHAPTER_MIN_SHARE ? [{ sectionId: id, words, target }] : [];
  });
}

const NARRATION_RULES = [
  'Write spoken text only: no stage directions, no brackets, no "cut to", no on-screen notes.',
  'Use ONLY the facts given, each cited by claimId. Never add a number, date, place, name or cause that is not in the cited facts.',
  'Open questions must sound open ("may", "is not yet known", "scientists are still studying").',
  'The hook is gripping but never exaggerated: no "unprecedented", "catastrophic" or "worst ever" unless a cited fact says so.',
  'Calm and clear, for a curious general audience; vary sentence length.',
  // 139 (DEC-179): length comes from explanation and connections, never from new facts.
  'Every chapter has targetWords. Write close to it (at least 85%). Reach it by explaining, not by adding facts:',
  '- what each fact means for the viewer, and why it matters;',
  '- how the facts connect: cause, effect and consequence, and how this chapter follows from the previous one;',
  '- general background a viewer needs to understand the facts (how a process works), told without any number, date, name or place that is not in the cited facts.',
  'Split a chapter into 2–6 segments of 2–4 sentences. Every segment cites the claimIds of the facts it explains, also when it only explains them.',
  'Begin each chapter after the first with one sentence that links it to the chapter before.',
  'The conclusion restates the take-away and the main connection without new facts.',
];

export const SCRIPT_DRAFT_PROMPT = {
  id: 'script.draft',
  version: '1.1',
  system: [
    'You write the English narration of a blueDotAtlas documentary from an approved outline.',
    ...NARRATION_RULES,
    'Answer with JSON only: {"chapters": [{"chapterId": string, "segments": [{"text": string, "claimIds": string[]}]}]}.',
  ].join('\n'),
  user: 'Title: {{title}}\n\nTarget length of the whole film: about {{targetMinutes}} minutes.\n\nOutline (chapters in order, each with targetWords):\n{{chapters}}\n\nFacts you may use:\n{{facts}}\n\nOpen questions:\n{{uncertainties}}',
  temperature: 0.5,
  maxOutputTokens: 16384,
  thinkingBudget: 2048,
  json: true,
} as const;

/**
 * Rewrites one chapter that came out too short (139, DEC-179): the same facts, explained
 * more fully and connected to the chapters around it. Nothing new is added.
 */
export const SCRIPT_EXPAND_PROMPT = {
  id: 'script.expand',
  version: '1.0',
  system: [
    'You revise one chapter of the English narration of a blueDotAtlas documentary. It is too short for its place in the film.',
    'Rewrite it to about targetWords words. Keep every fact and claimId it uses; you may also use the other facts listed for this chapter.',
    ...NARRATION_RULES,
    'Answer with JSON only: {"chapters": [{"chapterId": string, "segments": [{"text": string, "claimIds": string[]}]}]} with exactly this one chapter.',
  ].join('\n'),
  user: 'Title: {{title}}\n\nChapter to rewrite (targetWords, purpose, thesis):\n{{chapters}}\n\nCurrent narration of the chapter:\n{{current}}\n\nPrevious chapter ends with:\n{{before}}\n\nNext chapter begins with:\n{{after}}\n\nFacts you may use:\n{{facts}}\n\nOpen questions:\n{{uncertainties}}',
  temperature: 0.5,
  maxOutputTokens: 8192,
  thinkingBudget: 1024,
  json: true,
} as const;

/** The data the draft prompt receives: the outline and only the claims it plans. */
export function draftPromptInput(
  outline: OutlineV1,
  brief: Omit<ResearchBrief, 'generatedAt'>,
  budgetsFrom: Pick<OutlineV1, 'chapters'> = outline,
) {
  const planned = new Set(outline.chapters.flatMap((c) => c.claimIds));
  // Budgets come from the whole outline, also when only one chapter is written.
  const budgets = chapterBudgets(budgetsFrom);
  const totalSeconds = Object.values(chapterBudgets(budgetsFrom)).reduce(
    (n, b) => n + b.seconds,
    0,
  );
  return {
    title: outline.title,
    targetMinutes: Math.round(totalSeconds / 6) / 10,
    chapters: outline.chapters.map((c) => ({
      chapterId: c.id,
      section: c.section,
      title: c.title,
      purpose: c.purpose,
      thesis: c.thesis,
      targetWords: budgets[c.id]?.words ?? 0,
      claimIds: c.claimIds,
      keyPoints: c.keyPoints,
    })),
    facts: brief.facts
      .filter((f) => planned.has(f.claimId))
      .map((f) => ({
        claimId: f.claimId,
        statement: f.statement,
        figure: f.figure,
        when: f.when,
        caveats: f.caveats,
      })),
    uncertainties: brief.uncertainties.filter((u) => u.claimId && planned.has(u.claimId)),
  };
}

/**
 * Turns a model answer into a `script.v1` draft that follows the outline chapter by chapter.
 * Malformed answers are rejected, never repaired. Intents stay empty until 116.
 */
export function scriptFromModel(
  raw: string,
  outline: OutlineV1,
  brief: BriefLike,
): { ok: true; script: ScriptDocumentV1 } | { ok: false; errors: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return { ok: false, errors: ['The model answer is not JSON.'] };
  }
  const chapters = (json as { chapters?: unknown })?.chapters;
  if (!Array.isArray(chapters)) return { ok: false, errors: ['chapters: missing'] };
  const uncertain = new Set(brief.uncertainties.flatMap((u) => (u.claimId ? [u.claimId] : [])));
  const errors: string[] = [];
  const sections: ScriptSectionV1[] = [];
  for (const chapter of outline.chapters) {
    const answer = chapters.find(
      (c) => c && typeof c === 'object' && (c as { chapterId?: unknown }).chapterId === chapter.id,
    ) as { segments?: unknown } | undefined;
    if (!answer || !Array.isArray(answer.segments) || answer.segments.length === 0) {
      errors.push(`chapter ${chapter.id}: no segments`);
      continue;
    }
    sections.push({
      id: 's-' + chapter.id.replace(/^ch-/, ''),
      key: chapter.section,
      title: chapter.title,
      thesis: chapter.thesis,
      status: 'draft',
      segments: answer.segments.slice(0, 20).map((g, i) => {
        const seg = (g ?? {}) as { text?: unknown; claimIds?: unknown };
        const text = typeof seg.text === 'string' ? seg.text.trim() : '';
        const ids = Array.isArray(seg.claimIds)
          ? seg.claimIds.filter((c): c is string => typeof c === 'string').slice(0, 12)
          : [];
        return {
          id: `g-${chapter.id.replace(/^ch-/, '')}-${i + 1}`,
          text,
          sourceRefs: ids.map((claimId) => ({
            claimId,
            kind: uncertain.has(claimId) ? ('uncertainty' as const) : ('fact' as const),
          })),
          expectedDurationSeconds: segmentSeconds(text),
          visualIntent: null,
          animationIntent: null,
        };
      }),
    });
  }
  if (errors.length) return { ok: false, errors };
  const result = validateScriptDocument({
    schema: 'script.v1',
    projectId: outline.projectId,
    title: outline.title,
    language: 'en',
    basedOn: outline.basedOn,
    templateVersion: SCRIPT_TEMPLATE_VERSION,
    wordsPerSecond: NARRATION_WORDS_PER_SECOND,
    sections,
  });
  return result.ok
    ? { ok: true, script: result.document }
    : { ok: false, errors: result.errors.slice(0, 8) };
}

/** The data the expand prompt receives: one chapter, its current text and its neighbours. */
export function expandPromptInput(
  outline: OutlineV1,
  chapterId: string,
  script: Pick<ScriptDocumentV1, 'sections'>,
  brief: Omit<ResearchBrief, 'generatedAt'>,
) {
  const index = outline.chapters.findIndex((c) => c.id === chapterId);
  const chapter = outline.chapters[index]!;
  const sectionOf = (c: OutlineV1['chapters'][number] | undefined) =>
    c ? script.sections.find((s) => s.id === 's-' + c.id.replace(/^ch-/, '')) : undefined;
  const text = (c: OutlineV1['chapters'][number] | undefined) =>
    sectionOf(c)
      ?.segments.map((g) => g.text)
      .join(' ') ?? '';
  const base = draftPromptInput({ ...outline, chapters: [chapter] }, brief, outline);
  const before = text(outline.chapters[index - 1]);
  const after = text(outline.chapters[index + 1]);
  return {
    ...base,
    current: (sectionOf(chapter)?.segments ?? []).map((g) => ({
      text: g.text,
      claimIds: g.sourceRefs.map((r) => r.claimId),
    })),
    before: before ? before.slice(-300) : '(this is the first chapter)',
    after: after ? after.slice(0, 300) : '(this is the last chapter)',
  };
}
