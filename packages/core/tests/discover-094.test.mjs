// Roadmap 094: traffic light, comparison and source families. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareTopics, sourceFamilies, trafficLight } from '../dist/discover.js';

const crit = (values) =>
  ['novelty', 'explanatory', 'data', 'visual', 'sources', 'sensitivity'].map((id, i) => ({ id, label: id[0].toUpperCase() + id.slice(1), value: values[i], weight: 0.1, reasons: ['r'] }));
const card = (recommendation, warnings = [], values = [50, 50, 50, 50, 50, 0], overall = 60) => ({ version: 'x', overall, recommendation, criteria: crit(values), warnings, dataCandidates: [], disclaimer: 'd' });

test('094: traffic light from the scorecard', () => {
  assert.deepEqual(trafficLight(card('strong')), { light: 'green', label: 'Go', reasons: ['strong suitability, no open warning'] });
  const care = trafficLight(card('strong', [{ code: 'human_harm', severity: 'serious', message: 'People were harmed.' }]));
  assert.equal(care.light, 'amber', 'sensitivity asks for care, it does not rule a topic out');
  assert.deepEqual(care.reasons, ['People were harmed.']);
  assert.equal(trafficLight(card('possible')).light, 'amber');
  assert.equal(trafficLight(card('strong', [{ code: 'single_origin', severity: 'serious', message: 'One origin only.' }])).light, 'red');
  assert.deepEqual(trafficLight(card('weak')).reasons, ['weak suitability score']);
  assert.equal(trafficLight(card('strong', [{ code: 'x', severity: 'info', message: 'fyi' }])).light, 'green');
});

test('094: comparison marks the best values; sensitivity is never "best"', () => {
  const topic = (key, overall, origins, values) => ({
    key, label: key, itemCount: origins + 1, independentOrigins: origins, firstPublishedAt: null, lastPublishedAt: '2026-10-29T00:00:00Z',
    taxonomy: { primaryCategory: 'oceans', places: [{ label: 'Atlantic Ocean' }] },
    scorecard: card('strong', [], values, overall), originators: ['NOAA'],
  });
  const t = compareTopics([topic('a', 80, 3, [60, 70, 50, 50, 80, 40]), topic('b', 70, 1, [60, 90, 50, 50, 40, 0]), topic('c', 60, 1, [10, 10, 10, 10, 10, 10]), topic('d', 1, 1, [0, 0, 0, 0, 0, 0])]);
  assert.deepEqual(t.keys, ['a', 'b', 'c'], 'at most three topics');
  const by = Object.fromEntries(t.rows.map((r) => [r.label, r]));
  assert.deepEqual(by['Suitability (0–100)'].best, [0]);
  assert.deepEqual(by['Independent origins'].best, [0]);
  assert.deepEqual(by.Novelty.best, [0, 1]);
  assert.deepEqual(by.Explanatory.best, [1]);
  assert.deepEqual(by.Sensitivity.best, []);
  assert.deepEqual(by.Data.values, ['50', '50', '10']);
  assert.deepEqual(by.Category.values, ['Oceans', 'Oceans', 'Oceans']);
  assert.deepEqual(by['Traffic light'].values, ['Go', 'Go', 'Go']);
});

test('094: source families name institutions, else the source', () => {
  assert.deepEqual(
    sourceFamilies({
      independence: { origins: [{ canonicalId: 'n1', originator: 'nasa' }, { canonicalId: 'n2', originator: null }, { canonicalId: 'n3', originator: 'nasa' }] },
      members: [{ newsItemId: 'n2', sourceName: 'Example News' }],
    }),
    ['NASA', 'Example News'],
  );
});
