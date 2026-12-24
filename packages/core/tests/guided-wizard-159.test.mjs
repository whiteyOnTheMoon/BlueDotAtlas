// Roadmap 159 (DEC-181): the guided production wizard. Step list and the research estimate
// (how long a film the reviewed facts carry). Synthetic data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundCandidates, backgroundPagesPromptInput, BACKGROUND_PAGES, BACKGROUND_PAGES_PROMPT } from '../dist/background-research.js';
import { GUIDED_STEPS, guidedStepIndex, PLACEHOLDER_TITLE, RESEARCH_TARGET_SECONDS, researchEstimate } from '../dist/guided-wizard.js';
import { buildResearchBrief } from '../dist/research-brief.js';
import { claimTiming } from '../dist/research-dates.js';
import { reviewClaim } from '../dist/research-review.js';

const now = new Date('2026-12-20T12:00:00Z');
const topic = {
  key: 'c-00000000-0000-4000-8000-000000000159',
  label: 'Drought in the Four Corners',
  eventType: 'drought',
  namedEvent: null,
  firstPublishedAt: '2026-12-10T09:00:00Z',
  lastPublishedAt: '2026-12-18T18:00:00Z',
  itemCount: 3,
  independentOrigins: 2,
  taxonomy: { primaryCategory: 'extreme_weather', places: [{ label: 'Arizona' }], point: null },
  scorecard: { overall: 80, recommendation: 'strong', warnings: [], dataCandidates: [] },
  members: [{ title: 'Drought deepens', originalUrl: 'https://news.example.org/d', sourceName: 'Example', publishedAt: '2026-12-18T18:00:00Z' }],
};
let n = 0;
function claim(statement, kind = 'event', extra = {}) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const ev = [{ kind: 'primary', publisher: 'NOAA', stance: 'supports', url: `https://www.noaa.gov/${id}`, locator: 'paragraph 1', withdrawnAt: null, publishedAt: '2026-12-15T10:00:00Z' }];
  const c = { id, statement, kind, keyFigure: false, value: null, unit: null, status: 'supported', confidence: 'high', uncertaintyNote: null, ...extra };
  return { ...c, evidence: ev, review: reviewClaim(c, ev.map((e) => ({ ...e, withdrawn: false }))), timing: claimTiming({ kind, observedAt: kind === 'context' ? null : '2026-12-15T00:00:00Z' }, ev, now) };
}
const brief = (claims) => buildResearchBrief({ topic, claims, dataStand: { lines: [] }, generatedAt: now });

test('159: eight steps in the agreed order, one slug each', () => {
  assert.deepEqual(GUIDED_STEPS.map((s) => s.slug), ['topic', 'title', 'research', 'script', 'media', 'voice', 'video', 'publish']);
  assert.equal(guidedStepIndex('research'), 2);
  assert.equal(guidedStepIndex('notes'), -1);
  assert.equal(PLACEHOLDER_TITLE, 'New video');
  assert.equal(RESEARCH_TARGET_SECONDS, 480);
});

test('159: research estimate — no facts, a few facts, and enough material', () => {
  const none = researchEstimate(brief([]));
  assert.deepEqual(none, { facts: 0, background: 0, plannedSeconds: 0, ready: false, longEnough: false });

  const few = researchEstimate(brief([
    claim('Rain fell 40 % below normal this autumn.', 'measurement'),
    claim('Reservoirs dropped to a third of capacity.', 'event'),
    claim('Drought develops when evaporation exceeds rainfall for months.', 'context', { evidence: undefined }),
  ]));
  assert.equal(few.facts, 3);
  assert.equal(few.background, 1);
  assert.ok(few.plannedSeconds > 0 && few.plannedSeconds < RESEARCH_TARGET_SECONDS, String(few.plannedSeconds));
  assert.equal(few.longEnough, false);

  const many = [];
  for (let i = 0; i < 8; i++) many.push(claim(`Event ${i}: water use was cut in county ${i}.`, 'event'));
  for (let i = 0; i < 8; i++) many.push(claim(`Measurement ${i}: soil moisture fell by ${10 + i} % in basin ${i}.`, 'measurement'));
  for (let i = 0; i < 8; i++) many.push(claim(`Background ${i}: warmer air leads to more evaporation in region ${i}.`, 'context'));
  const rich = researchEstimate(brief(many));
  assert.ok(rich.plannedSeconds > few.plannedSeconds, 'more facts, longer film');
  assert.equal(rich.ready, true, 'enough material for a script');
  assert.equal(rich.longEnough, rich.plannedSeconds >= RESEARCH_TARGET_SECONDS);
});

test('159: background rounds skip pages already read unless the editor enters them', () => {
  const known = [BACKGROUND_PAGES.drought[0], 'https://www.usgs.gov/water-science-school/droughts/'];
  const c = backgroundCandidates({
    own: [BACKGROUND_PAGES.drought[0]],
    suggested: ['https://www.usgs.gov/water-science-school/droughts', 'https://www.nasa.gov/drought-explainer'],
    eventType: 'drought',
    known,
  });
  assert.deepEqual(c.map((x) => x.origin + ' ' + x.url), [
    'own ' + BACKGROUND_PAGES.drought[0],
    'suggested https://www.nasa.gov/drought-explainer',
    ...BACKGROUND_PAGES.drought.slice(1).map((u) => 'curated ' + u),
  ]);
  const input = backgroundPagesPromptInput({ label: topic.label, eventType: 'drought', places: [], members: [] }, known);
  assert.match(input.known, /usgs\.gov/);
  assert.equal(backgroundPagesPromptInput({ label: 'x', eventType: null, places: [], members: [] }).known, '(none)');
  assert.match(BACKGROUND_PAGES_PROMPT.user, /\{\{known\}\}/);
  assert.equal(BACKGROUND_PAGES_PROMPT.version, '1.1');
});
