// Roadmap 115: narration is bound to the cited claims. Synthetic brief and model answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOutlineFromBrief } from '../dist/outline.js';
import { checkNarration, draftPromptInput, markForRevision, monthsIn, numbersIn, scriptFromModel, SCRIPT_DRAFT_PROMPT } from '../dist/narration.js';

const fact = (claimId, statement, keyFigure = false, when = 'on 1 May 2026') => ({ claimId, statement, figure: null, keyFigure, verdict: 'confirmed', when, caveats: [], sources: [] });
const brief = {
  schema: 'research-brief.v1', version: 'v', topic: { key: 'c-x', title: 'Storm Synth', category: null, categoryLabel: null, places: [], point: null, score: 80, recommendation: 'go' },
  situation: 'A synthetic storm intensified rapidly.', chronology: [],
  facts: [fact('c1', 'Winds rose by 100 km/h within a day.', true), fact('c2', 'The storm made landfall on 2 May.', false, 'on 2 May 2026'), fact('c3', 'Warm ocean water fuels the storm.'), fact('c4', 'Rainfall reached 300 mm.'), fact('c5', 'The storm formed on 29 April.', false, 'on 29 April 2026')],
  uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }], notUsed: [], sources: [], visualIdeas: [],
  dramaturgy: [{ beat: 'hook', text: '', claimIds: ['c1'] }, { beat: 'evidence', text: '', claimIds: ['c2', 'c4', 'c5'] }, { beat: 'uncertainty', text: '', claimIds: ['u1'] }],
  dataStand: [], readiness: { ready: true, issues: [] },
};
const outline = draftOutlineFromBrief({ projectId: '00000000-0000-4000-8000-000000000115', title: 'Storm Synth', basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, brief });
const answer = (override = {}) => JSON.stringify({ chapters: outline.chapters.map((c) => ({ chapterId: c.id, segments: override[c.id] ?? [{ text: { hook: 'Within a single day, its winds rose by one hundred kilometres per hour.', context: 'The storm formed on 29 April.', event: 'It made landfall on 2 May, and rainfall reached 300 mm.', science: 'Warm ocean water is its fuel.', consequences: 'How much damage it caused is not yet known.', conclusion: 'Warm water makes storms stronger, faster.' }[c.section], claimIds: c.claimIds }] })) });

test('115: numbers and months in text are found, spelled or written', () => {
  assert.deepEqual(numbersIn('Winds of one hundred and twenty km/h, 1,200 homes, 3.5 m, the 2nd day, 30%'), [1200, 3.5, 2, 30, 120]);
  assert.deepEqual(numbersIn('It looked like one of many storms.'), [1]);
  assert.deepEqual(monthsIn('On 2 May it may turn. In April it formed.'), ['may', 'april']);
});

test('115: a faithful draft passes; prompt input holds only planned claims', () => {
  const r = scriptFromModel(answer(), outline, brief);
  assert.equal(r.ok, true, r.ok ? '' : r.errors.join('; '));
  assert.equal(r.script.sections.length, outline.chapters.length);
  assert.equal(r.script.sections.find((s) => s.key === 'consequences').segments[0].sourceRefs[0].kind, 'uncertainty');
  const check = checkNarration(r.script, brief, outline);
  assert.equal(check.ok, true, JSON.stringify(check.findings));
  const input = draftPromptInput(outline, brief);
  assert.deepEqual(input.facts.map((f) => f.claimId).sort(), [...new Set(outline.chapters.flatMap((c) => c.claimIds))].filter((c) => c.startsWith('c')).sort());
  assert.match(SCRIPT_DRAFT_PROMPT.system, /Never add a number/);
});

test('115: a wrong number and an invented date lead to revision; other sections stay', () => {
  const hook = outline.chapters.find((c) => c.section === 'hook');
  const event = outline.chapters.find((c) => c.section === 'event');
  const r = scriptFromModel(answer({
    [hook.id]: [{ text: 'Within a single day, its winds rose by 150 km/h.', claimIds: ['c1'] }],
    [event.id]: [{ text: 'It made landfall in June.', claimIds: event.claimIds }],
  }), outline, brief);
  const check = checkNarration(r.script, brief, outline);
  assert.equal(check.ok, false);
  const codes = check.findings.filter((f) => f.severity === 'issue').map((f) => f.code).sort();
  assert.deepEqual(codes, ['unsupported_month', 'unsupported_number']);
  const marked = markForRevision(r.script, check);
  assert.deepEqual(marked.sections.filter((s) => s.status === 'needs_review').map((s) => s.key).sort(), ['event', 'hook']);
  assert.ok(marked.sections.filter((s) => !['hook', 'event'].includes(s.key)).every((s) => s.status === 'draft'));
});

test('115: unsourced numbers, unknown claims, settled open questions and hype are flagged', () => {
  const cons = outline.chapters.find((c) => c.section === 'consequences');
  const ctx = outline.chapters.find((c) => c.section === 'context');
  const hook = outline.chapters.find((c) => c.section === 'hook');
  const r = scriptFromModel(answer({
    [cons.id]: [{ text: 'The damage was enormous.', claimIds: ['u1'] }],
    [ctx.id]: [{ text: 'About 5000 people live on this coast.', claimIds: [] }, { text: 'Officials said more.', claimIds: ['made-up'] }],
    [hook.id]: [{ text: 'An unprecedented storm: winds rose by 100 km/h in a day.', claimIds: ['c1'] }],
  }), outline, brief);
  const check = checkNarration(r.script, brief, outline);
  const byCode = Object.fromEntries(check.findings.map((f) => [f.code, f.severity]));
  assert.equal(byCode.uncertainty_not_marked, 'issue');
  assert.equal(byCode.unsourced_fact, 'issue');
  assert.equal(byCode.unknown_claim, 'issue');
  assert.equal(byCode.exaggeration, 'warning');
  // A number from another claim is a misattribution warning, not an invention.
  const misattributed = scriptFromModel(answer({ [hook.id]: [{ text: 'Winds rose by 100 km/h and rain reached 300 mm.', claimIds: ['c1'] }] }), outline, brief);
  const m = checkNarration(misattributed.script, brief, outline);
  assert.ok(m.findings.some((f) => f.code === 'number_from_other_claim' && f.severity === 'warning'));
});

test('115: malformed model answers are refused, never repaired', () => {
  assert.equal(scriptFromModel('no json', outline, brief).ok, false);
  assert.equal(scriptFromModel(JSON.stringify({ chapters: [] }), outline, brief).ok, false);
  const direction = scriptFromModel(answer({ [outline.chapters[0].id]: [{ text: '[VISUAL: storm] Winds rose by 100 km/h.', claimIds: ['c1'] }] }), outline, brief);
  assert.equal(direction.ok, false);
});
