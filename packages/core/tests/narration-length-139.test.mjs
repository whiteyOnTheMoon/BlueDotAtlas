// Roadmap 139 (DEC-179): the script fills the length its outline plans. Every chapter gets a
// word budget from the template (111); chapters well below it are found and can be expanded
// from the same facts. Synthetic outline, script and brief.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planScriptStructure } from '../dist/script-template.js';
import { CHAPTER_MIN_SHARE, chapterBudgets, draftPromptInput, expandPromptInput, SCRIPT_DRAFT_PROMPT, SCRIPT_EXPAND_PROMPT, shortSections } from '../dist/narration.js';

const fact = (claimId, statement) => ({ claimId, statement, figure: null, keyFigure: false, verdict: 'confirmed', when: 'in 2026', caveats: [], sources: [] });
const brief = {
  facts: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'].map((c) => fact(c, `Fact ${c}.`)),
  uncertainties: [],
};
const chapter = (id, section, claimIds) => ({ id, section, title: id, purpose: 'Purpose.', thesis: 'Thesis.', claimIds, keyPoints: [], visualOptions: [] });
const outline = {
  schema: 'outline.v1', projectId: '00000000-0000-4000-8000-000000000139', title: 'Drought Synth',
  basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, templateVersion: 'x',
  chapters: [
    chapter('ch-hook', 'hook', ['c1']),
    chapter('ch-context', 'context', ['c2', 'c3']),
    chapter('ch-event-a', 'event', ['c4', 'c5']),
    chapter('ch-event-b', 'event', ['c6']),
    chapter('ch-science', 'science', ['c7']),
    chapter('ch-end', 'conclusion', []),
  ],
};
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const scriptWith = (counts) => ({
  sections: outline.chapters.map((c) => ({
    id: 's-' + c.id.replace(/^ch-/, ''),
    segments: [{ text: words(counts[c.id] ?? 0), sourceRefs: c.claimIds.map((claimId) => ({ claimId, kind: 'fact' })) }],
  })),
});

test('139: chapter budgets add up to the planned film and split a section by its points', () => {
  const budgets = chapterBudgets(outline);
  const plan = planScriptStructure({ hook: 1, context: 2, event: 3, science: 1, conclusion: 1 });
  const total = Object.values(budgets).reduce((n, b) => n + b.seconds, 0);
  assert.ok(Math.abs(total - plan.totalSeconds) <= outline.chapters.length, `${total} vs ${plan.totalSeconds}`);
  // Two event chapters share the event budget 2 : 1.
  assert.ok(budgets['ch-event-a'].words > budgets['ch-event-b'].words * 1.8);
  assert.ok(Object.values(budgets).every((b) => b.words > 0));
});

test('139: the draft prompt asks for target words and explanation, not new facts', () => {
  const input = draftPromptInput(outline, { ...brief, dramaturgy: [] });
  assert.ok(input.chapters.every((c) => c.targetWords > 0));
  assert.ok(input.targetMinutes > 0);
  assert.equal(SCRIPT_DRAFT_PROMPT.version, '1.1');
  assert.match(SCRIPT_DRAFT_PROMPT.system, /targetWords/);
  assert.match(SCRIPT_DRAFT_PROMPT.system, /cause, effect and consequence/);
  assert.match(SCRIPT_DRAFT_PROMPT.system, /Never add a number/);
  assert.match(SCRIPT_DRAFT_PROMPT.user, /\{\{targetMinutes\}\}/);
  // A single chapter keeps the budget it has in the whole film.
  const single = draftPromptInput({ ...outline, chapters: [outline.chapters[2]] }, { ...brief, dramaturgy: [] }, outline);
  assert.equal(single.chapters[0].targetWords, chapterBudgets(outline)['ch-event-a'].words);
});

test('139: chapters well below their budget are short; full ones are not', () => {
  const budgets = chapterBudgets(outline);
  const full = Object.fromEntries(Object.entries(budgets).map(([id, b]) => [id, b.words]));
  assert.deepEqual(shortSections(scriptWith(full), outline), []);
  // A one-sentence-per-fact draft, like the real run (~1:40 instead of ~4 min).
  const thin = Object.fromEntries(Object.entries(budgets).map(([id, b]) => [id, Math.round(b.words * 0.4)]));
  const short = shortSections(scriptWith(thin), outline);
  assert.equal(short.length, outline.chapters.length);
  assert.ok(short.every((s) => s.words < s.target * CHAPTER_MIN_SHARE));
  // Just above the threshold is not short.
  const near = { ...full, 'ch-science': Math.ceil(budgets['ch-science'].words * CHAPTER_MIN_SHARE) };
  assert.deepEqual(shortSections(scriptWith(near), outline), []);
});

test('139: the expand prompt gets the chapter, its current text and its neighbours', () => {
  const script = scriptWith({ 'ch-context': 30, 'ch-event-a': 20, 'ch-event-b': 25 });
  const input = expandPromptInput(outline, 'ch-event-a', script, { ...brief, dramaturgy: [] });
  assert.deepEqual(input.chapters.map((c) => c.chapterId), ['ch-event-a']);
  assert.equal(input.chapters[0].targetWords, chapterBudgets(outline)['ch-event-a'].words);
  assert.deepEqual(input.facts.map((f) => f.claimId), ['c4', 'c5']);
  assert.equal(input.current[0].text.split(' ').length, 20);
  assert.deepEqual(input.current[0].claimIds, ['c4', 'c5']);
  assert.match(input.before, /word29$/);
  assert.match(input.after, /^word0/);
  const first = expandPromptInput(outline, 'ch-hook', script, { ...brief, dramaturgy: [] });
  assert.match(first.before, /first chapter/);
  for (const key of ['current', 'before', 'after', 'chapters', 'facts', 'uncertainties', 'title'])
    assert.match(SCRIPT_EXPAND_PROMPT.user, new RegExp(`\\{\\{${key}\\}\\}`));
  assert.match(SCRIPT_EXPAND_PROMPT.system, /Keep every fact/);
});
