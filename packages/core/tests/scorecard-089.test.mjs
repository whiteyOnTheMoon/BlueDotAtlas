import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCORE_CRITERIA, SCORECARD_DISCLAIMER, SCORECARD_VERSION, scoreTopic } from '../dist/scorecard.js';

const now = new Date('2026-10-30T12:00:00Z');
const storm = {
  eventType: 'tropical_cyclone',
  namedEvent: 'storm:melissa',
  categories: ['extreme_weather', 'natural_disasters', 'satellites'],
  institutions: ['nasa', 'noaa', 'nhc'],
  hasMapPoint: true,
  placeCount: 2,
  itemCount: 5,
  independentOrigins: 3,
  primaryOrigins: 2,
  firstPublishedAt: '2026-10-27T15:00:00Z',
  lastPublishedAt: '2026-10-29T12:00:00Z',
  // Synthetic texts written for this test.
  texts: ['Satellites measured record rainfall as Hurricane Melissa stalled; scientists explain why warm water fuels the storm.'],
  now,
};

test('089: every recommendation has traceable partial scores, reasons and a disclaimer', () => {
  const card = scoreTopic(storm);
  assert.equal(card.version, SCORECARD_VERSION);
  assert.deepEqual(card.criteria.map((c) => c.id), ['novelty', 'explanatory', 'data', 'visual', 'sources', 'sensitivity']);
  for (const c of card.criteria) {
    assert.ok(c.value >= 0 && c.value <= 100, c.id);
    assert.ok(c.reasons.length >= 1 && c.reasons.every((r) => typeof r === 'string' && r.length > 3), c.id);
    assert.equal(c.weight, SCORE_CRITERIA[c.id].weight);
  }
  // Reproducible from the parts: weighted sum minus 15 % of the sensitivity.
  const sens = card.criteria.find((c) => c.id === 'sensitivity').value;
  const recomputed = Math.round(Math.max(0, Math.min(100, card.criteria.reduce((s, c) => s + c.value * c.weight, 0) - sens * 0.15)));
  assert.equal(card.overall, recomputed);
  assert.equal(Object.values(SCORE_CRITERIA).reduce((s, c) => s + c.weight, 0).toFixed(2), '1.00');
  assert.equal(card.disclaimer, SCORECARD_DISCLAIMER);
  assert.match(card.disclaimer, /not a measure of truth/);
  assert.equal(card.recommendation, 'strong');
  assert.ok(card.dataCandidates.includes('NHC best track (HURDAT2)'));
  const sources = card.criteria.find((c) => c.id === 'sources');
  assert.deepEqual(sources.reasons, ['3 independent origins from 5 reports', '2 from a scientific institution']);
  // Two reposts are named, and ongoing disasters always warn.
  assert.deepEqual(card.warnings.map((w) => w.code).sort(), ['ongoing', 'reposts']);
});

test('089: single origin, human harm and missing data are warned about and lower the score', () => {
  const thin = scoreTopic({
    ...storm,
    eventType: null,
    namedEvent: null,
    categories: ['natural_disasters'],
    institutions: [],
    hasMapPoint: false,
    placeCount: 0,
    itemCount: 1,
    independentOrigins: 1,
    primaryOrigins: 0,
    texts: ['Twelve people died and dozens are missing after the collapse.'],
  });
  assert.equal(thin.recommendation, 'weak');
  const codes = thin.warnings.map((w) => w.code).sort();
  assert.deepEqual(codes, ['human_harm', 'no_dataset', 'no_map', 'no_primary', 'ongoing', 'single_origin']);
  assert.equal(thin.warnings.find((w) => w.code === 'single_origin').severity, 'serious');
  assert.equal(thin.warnings.find((w) => w.code === 'human_harm').severity, 'serious');
  const sens = thin.criteria.find((c) => c.id === 'sensitivity');
  assert.ok(sens.value >= 80, String(sens.value));
  assert.ok(sens.reasons[0].startsWith('human harm reported: '));
  assert.ok(thin.overall < scoreTopic(storm).overall);

  // The same topic with harm reported scores lower than without.
  const harmed = scoreTopic({ ...storm, texts: [...storm.texts, 'At least 30 deaths were confirmed.'] });
  assert.ok(harmed.overall < scoreTopic(storm).overall);
  assert.ok(harmed.warnings.some((w) => w.code === 'human_harm'));
});

test('089: novelty decays; undated and stale topics warn', () => {
  const old = scoreTopic({ ...storm, lastPublishedAt: '2026-09-20T00:00:00Z', firstPublishedAt: '2026-09-18T00:00:00Z' });
  assert.equal(old.criteria.find((c) => c.id === 'novelty').value, 0);
  assert.ok(old.warnings.some((w) => w.code === 'stale'));
  assert.ok(!old.warnings.some((w) => w.code === 'ongoing'));
  const undated = scoreTopic({ ...storm, firstPublishedAt: null, lastPublishedAt: null });
  assert.ok(undated.warnings.some((w) => w.code === 'undated'));
  // Deterministic.
  assert.deepEqual(scoreTopic(storm), scoreTopic(storm));
});
