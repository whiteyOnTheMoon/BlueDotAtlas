// Roadmap 114: outline from the research brief; every chapter has a purpose and rests on
// claims of the frozen snapshot. Synthetic brief.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkOutline, draftOutlineFromBrief, outlineFromModel, outlinePromptInput, OUTLINE_PROMPT } from '../dist/outline.js';

const fact = (claimId, statement, keyFigure = false) => ({ claimId, statement, figure: null, keyFigure, verdict: 'confirmed', when: 'on 1 May 2026', caveats: [], sources: [] });
const brief = {
  schema: 'research-brief.v1',
  version: 'brief-093-v1',
  topic: { key: 'c-x', title: 'Storm Synth', category: null, categoryLabel: null, places: ['Coast'], point: null, score: 80, recommendation: 'go' },
  situation: 'A synthetic storm intensified rapidly near a synthetic coast.',
  chronology: [],
  facts: [
    fact('c1', 'Winds rose by 100 km/h within a day.', true),
    fact('c2', 'The storm made landfall on 2 May.'),
    fact('c3', 'Warm ocean water fuels the storm through evaporation.'),
    fact('c4', 'Rainfall reached 300 mm in the city.'),
    fact('c5', 'The storm formed on 29 April.'),
    fact('c6', 'Sea surface temperature was 30 °C.'),
  ],
  uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }],
  notUsed: [],
  sources: [],
  visualIdeas: [{ type: 'map', idea: 'Track map', claimId: null }, { type: 'chart', idea: 'Wind chart', claimId: 'c1' }],
  dramaturgy: [
    { beat: 'hook', text: '', claimIds: ['c1'] },
    { beat: 'context', text: '', claimIds: [] },
    { beat: 'evidence', text: '', claimIds: ['c2', 'c3', 'c4', 'c5'] },
    { beat: 'uncertainty', text: '', claimIds: ['u1'] },
    { beat: 'outlook', text: '', claimIds: [] },
  ],
  dataStand: [],
  readiness: { ready: true, issues: [] },
};
const frame = { projectId: '00000000-0000-4000-8000-000000000114', basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) } };

test('114: deterministic draft gives every chapter a purpose and linked claims', () => {
  const o = draftOutlineFromBrief({ ...frame, title: 'Storm Synth', brief });
  assert.deepEqual(o.chapters.map((c) => c.section), ['hook', 'context', 'event', 'science', 'consequences', 'conclusion']);
  for (const ch of o.chapters) {
    assert.ok(ch.purpose.length > 10);
    if (ch.section !== 'conclusion') assert.ok(ch.claimIds.length > 0, ch.id);
  }
  assert.deepEqual(o.chapters[0].claimIds, ['c1']);
  assert.ok(o.chapters.find((c) => c.section === 'science').claimIds.includes('c3'));
  assert.deepEqual(o.chapters.find((c) => c.section === 'consequences').claimIds, ['u1']);
  const check = checkOutline(o, brief);
  assert.equal(check.ok, true, JSON.stringify(check.issues));
});

test('114: invented claims, chapters without claims and missing sections are blocked', () => {
  const o = draftOutlineFromBrief({ ...frame, title: 'Storm Synth', brief });
  o.chapters[2].claimIds = ['c2', 'invented-99'];
  o.chapters[1].claimIds = [];
  o.chapters = o.chapters.filter((c) => c.section !== 'conclusion');
  const check = checkOutline(o, brief);
  assert.equal(check.ok, false);
  const codes = check.issues.map((i) => i.code);
  assert.ok(codes.includes('unknown_claim'));
  assert.ok(codes.includes('no_claim'));
  assert.ok(codes.includes('missing_section'));
});

test('114: thin material is rejected instead of padded; warnings name unused key facts', () => {
  const thin = { ...brief, facts: [fact('c1', 'Winds rose.', true)], uncertainties: [], dramaturgy: [{ beat: 'hook', text: '', claimIds: ['c1'] }] };
  const o = draftOutlineFromBrief({ ...frame, title: 'Thin', brief: thin });
  const check = checkOutline(o, thin);
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.code === 'missing_section' || i.code === 'too_thin'));

  const full = draftOutlineFromBrief({ ...frame, title: 'Storm Synth', brief });
  full.chapters[0].claimIds = ['c2'];
  full.chapters[2].claimIds = full.chapters[2].claimIds.filter((c) => c !== 'c2');
  assert.ok(checkOutline(full, brief).warnings.some((w) => w.code === 'key_fact_unused'));
});

test('114: model answers are parsed strictly; prompt input holds only the brief', () => {
  const good = JSON.stringify({ title: 'T', chapters: [{ id: 'a1', section: 'hook', title: 'H', purpose: 'Open strongly on the key figure.', thesis: 'Fast.', claimIds: ['c1'], keyPoints: [], visualOptions: [] }] });
  const r = outlineFromModel('```json\n' + good + '\n```', { ...frame, fallbackTitle: 'x' });
  assert.equal(r.ok, true);
  assert.equal(outlineFromModel('not json', { ...frame, fallbackTitle: 'x' }).ok, false);
  const bad = outlineFromModel(JSON.stringify({ chapters: [{ id: 'a1', section: 'filler', title: 'H', purpose: 'p', thesis: 't' }] }), { ...frame, fallbackTitle: 'x' });
  assert.equal(bad.ok, false);
  const input = outlinePromptInput(brief);
  assert.deepEqual(Object.keys(input).sort(), ['facts', 'situation', 'topic', 'uncertainties', 'visualIdeas']);
  assert.ok(input.facts.every((f) => f.claimId));
  assert.match(OUTLINE_PROMPT.system, /Never add numbers/);
});
