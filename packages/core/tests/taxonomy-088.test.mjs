import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyTopic,
  coordinatesIn,
  isTopicCategory,
  PLACE_GEO,
  placeLocation,
  TAXONOMY_VERSION,
  TOPIC_CATEGORIES,
  topicCategories,
} from '../dist/taxonomy.js';
import { PLACES } from '../dist/clustering.js';

// Synthetic texts written for this test.
test('088: seven categories with German labels', () => {
  assert.deepEqual(topicCategories, ['climate_change', 'extreme_weather', 'oceans', 'satellites', 'natural_disasters', 'ecosystems', 'geology']);
  assert.deepEqual(Object.values(TOPIC_CATEGORIES).map((c) => c.de), ['Klimawandel', 'Extremwetter', 'Ozeane', 'Satelliten', 'Naturkatastrophen', 'Ökosysteme', 'Geologie']);
  assert.equal(isTopicCategory('oceans'), true);
  assert.equal(isTopicCategory('sports'), false);
  assert.equal(TAXONOMY_VERSION, 'taxonomy-088-v1');
});

test('088: topics are classified with reasons', () => {
  const storm = classifyTopic({
    texts: ['Hurricane Melissa makes landfall in Jamaica', 'Storm surge and record rainfall; thousands evacuated as damage mounts.'],
    eventType: 'tropical_cyclone',
    places: ['jamaica', 'caribbean'],
    firstPublishedAt: '2026-10-27T15:00:00.000Z',
    lastPublishedAt: '2026-10-29T12:00:00.000Z',
  });
  assert.equal(storm.primaryCategory, 'extreme_weather');
  assert.deepEqual(storm.categories.map((c) => c.id), ['extreme_weather', 'natural_disasters']);
  assert.ok(storm.categories[0].reasons.includes('event type: tropical cyclone'));
  assert.ok(storm.categories[0].reasons.some((r) => r.startsWith('keywords: ') && r.includes('storm surge')));
  assert.deepEqual(storm.time, { start: '2026-10-27T15:00:00.000Z', end: '2026-10-29T12:00:00.000Z' });

  const quake = classifyTopic({ texts: ['M 7.1 earthquake off northern Japan', 'The fault ruptured along the plate boundary.'], eventType: 'earthquake', places: ['japan'] });
  assert.equal(quake.primaryCategory, 'geology');
  assert.ok(quake.categories.some((c) => c.id === 'natural_disasters'));

  const bloom = classifyTopic({ texts: ['Phytoplankton bloom colors the Barents Sea', 'The Landsat 9 satellite captured swirls of marine plankton.'], eventType: 'algal_bloom', places: ['arctic'] });
  assert.equal(bloom.primaryCategory, 'oceans');
  assert.deepEqual(bloom.categories.map((c) => c.id).sort(), ['ecosystems', 'oceans', 'satellites']);

  const climate = classifyTopic({ texts: ['2026 was among the warmest years on record', 'Greenhouse gas emissions and global warming continue, the IPCC says.'] });
  assert.equal(climate.primaryCategory, 'climate_change');

  const nothing = classifyTopic({ texts: ['Agency updates its website'] });
  assert.deepEqual([nothing.categories, nothing.primaryCategory, nothing.location.point], [[], null, null]);
});

test('088: place chain, point and bbox for maps', () => {
  const loc = placeLocation(['florida', 'caribbean', 'cuba', 'united_states']);
  assert.deepEqual(loc.places.map((p) => p.id), ['florida', 'cuba']);
  assert.deepEqual(loc.places[0], { id: 'florida', label: 'Florida', kind: 'state', iso: 'US-FL', lat: 28, lon: -82 });
  assert.deepEqual(loc.placeChain, ['atlantic', 'caribbean', 'cuba', 'florida', 'north_america', 'united_states']);
  assert.deepEqual(loc.point, { lat: 28, lon: -82, source: 'place', placeId: 'florida' });
  assert.deepEqual(loc.bbox, [-82, 21.5, -79.5, 28]);

  const fromText = placeLocation(['japan'], ['Epicentre at 40.5°N 142.1°E, off Hachinohe']);
  assert.deepEqual(fromText.point, { lat: 40.5, lon: 142.1, source: 'text', placeId: null });
  assert.deepEqual(placeLocation([]), { places: [], placeChain: [], point: null, bbox: null });
});

test('088: coordinates in text', () => {
  assert.deepEqual(coordinatesIn('45.2° N, 141.3° W'), { lat: 45.2, lon: -141.3 });
  assert.deepEqual(coordinatesIn('at 12S 77W'), { lat: -12, lon: -77 });
  assert.deepEqual(coordinatesIn('latitude -33.4, longitude -70.6'), { lat: -33.4, lon: -70.6 });
  assert.equal(coordinatesIn('95N 200E'), null);
  assert.equal(coordinatesIn('no coordinates here'), null);
});

test('088: every gazetteer place has a map reference and valid coordinates', () => {
  for (const id of Object.keys(PLACES)) {
    const g = PLACE_GEO[id];
    assert.ok(g, id);
    assert.ok(Math.abs(g.lat) <= 90 && Math.abs(g.lon) <= 180, id);
  }
  assert.deepEqual(Object.keys(PLACE_GEO).sort(), Object.keys(PLACES).sort());
});
