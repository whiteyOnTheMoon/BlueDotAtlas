import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CLUSTERING_VERSION,
  clusterNewsItems,
  conflictBetween,
  itemFeatures,
} from '../dist/clustering.js';

// Synthetic headlines and summaries written for this test (no publisher text).
const items = [
  { id: 'melissa-noaa', publishedAt: '2026-10-27T15:00:00Z', title: 'Hurricane Melissa strengthens to Category 5 south of Jamaica', summary: 'NOAA hurricane hunters measured extreme winds as Melissa crawls toward Jamaica.' },
  { id: 'melissa-nasa', publishedAt: '2026-10-28T09:00:00Z', title: 'Satellites watch Melissa make landfall in Jamaica', summary: 'NASA instruments tracked the eye of Hurricane Melissa as it crossed Jamaica with record rainfall.' },
  { id: 'melissa-press', publishedAt: '2026-10-29T12:00:00Z', title: 'Jamaica counts damage after Hurricane Melissa; storm heads for Cuba', summary: 'The National Hurricane Center expects Melissa to weaken over eastern Cuba.' },
  { id: 'erin', publishedAt: '2026-10-28T10:00:00Z', title: 'Hurricane Erin forms in the open Atlantic', summary: 'Erin is expected to stay far from land, the National Hurricane Center says.' },
  { id: 'quake-japan-usgs', publishedAt: '2026-11-03T02:10:00Z', title: 'M 7.1 - 45 km E of Hachinohe, Japan', summary: 'Earthquake of magnitude 7.1 off the coast of northern Japan; tsunami advisory lifted.' },
  { id: 'quake-japan-news', publishedAt: '2026-11-03T08:00:00Z', title: 'Strong 7.1-magnitude earthquake shakes northern Japan', summary: 'The quake struck offshore; the USGS and the Japan Meteorological Agency recorded strong shaking.' },
  { id: 'quake-chile', publishedAt: '2026-11-03T05:00:00Z', title: 'M 6.4 earthquake strikes northern Chile', summary: 'A magnitude 6.4 earthquake struck near Antofagasta, Chile, the USGS reports.' },
  { id: 'fire-ca-1', publishedAt: '2026-08-10T18:00:00Z', title: 'Wildfire spreads across the hills of Southern California', summary: 'Satellites see a large smoke plume as the wildfire grows near Los Angeles.' },
  { id: 'fire-ca-2', publishedAt: '2026-08-12T07:00:00Z', title: 'Burn scar from California wildfire visible from orbit', summary: 'The Los Angeles wildfire left a burn scar visible in new satellite imagery.' },
  { id: 'fire-au', publishedAt: '2026-08-11T03:00:00Z', title: 'Wildfire burns through bushland in New South Wales, Australia', summary: 'Smoke from the Australian wildfire drifted over the Tasman Sea.' },
  { id: 'bloom', publishedAt: '2026-08-11T12:00:00Z', title: 'Phytoplankton bloom colors the Barents Sea', summary: 'Swirls of green and blue mark an algal bloom in the Arctic.' },
  { id: 'melissa-late', publishedAt: '2026-11-25T12:00:00Z', title: 'Jamaica rebuilds a month after Hurricane Melissa', summary: 'Recovery continues after the Category 5 storm.' },
];

const groups = (clusters) =>
  clusters.map((c) => c.members.map((m) => m.id).sort().join('+')).sort();

test('086: same event is grouped, different events stay apart', () => {
  const clusters = clusterNewsItems(items);
  assert.deepEqual(groups(clusters), [
    'bloom',
    'erin',
    'fire-au',
    'fire-ca-1+fire-ca-2',
    'melissa-late',
    'melissa-nasa+melissa-noaa+melissa-press',
    'quake-chile',
    'quake-japan-news+quake-japan-usgs',
  ]);
});

test('086: clusters carry label, signals and reasons', () => {
  const clusters = clusterNewsItems(items);
  const melissa = clusters.find((c) => c.key === 'c-melissa-noaa');
  assert.ok(melissa);
  assert.equal(melissa.label, 'Tropical cyclone Melissa');
  assert.equal(melissa.eventType, 'tropical_cyclone');
  assert.equal(melissa.namedEvent, 'storm:melissa');
  assert.equal(melissa.places[0], 'jamaica');
  assert.equal(melissa.firstPublishedAt, '2026-10-27T15:00:00.000Z');
  assert.equal(melissa.lastPublishedAt, '2026-10-29T12:00:00.000Z');
  const nasa = melissa.members.find((m) => m.id === 'melissa-nasa');
  assert.equal(nasa.linkedTo, 'melissa-noaa');
  assert.ok(nasa.reasons.includes('same named storm: Melissa'), nasa.reasons.join(' | '));
  assert.ok(nasa.reasons.includes('same event type: tropical cyclone'));
  assert.ok(nasa.reasons.some((r) => r.startsWith('shared place: Jamaica')));
  assert.ok(nasa.reasons.some((r) => /^published 18 h apart$/.test(r)));
  assert.deepEqual(melissa.members[0].reasons, ['first report of this event']);

  const japan = clusters.find((c) => c.key === 'c-quake-japan-usgs');
  assert.equal(japan.label, 'M7.1 Earthquake near Japan');
  assert.ok(japan.members[1].reasons.includes('same magnitude: M7.1'));
  // Near misses are explained, not silently dropped.
  assert.ok(
    japan.keptApartFrom.some((k) => k.key === 'c-quake-chile' && /different magnitudes|different places/.test(k.reason)),
    JSON.stringify(japan.keptApartFrom),
  );
  const erin = clusters.find((c) => c.key === 'c-erin');
  assert.ok(erin.keptApartFrom.some((k) => k.key === 'c-melissa-noaa' && k.reason.includes('different named storms')));
});

test('086: hard rules', () => {
  const f = Object.fromEntries(items.map((i) => [i.id, itemFeatures(i)]));
  assert.equal(conflictBetween(f['melissa-noaa'], f['erin']).rule, 'named_event');
  assert.equal(conflictBetween(f['quake-japan-usgs'], f['quake-chile']).rule, 'magnitude');
  assert.equal(conflictBetween(f['fire-ca-1'], f['fire-au']).rule, 'place');
  assert.equal(conflictBetween(f['melissa-noaa'], f['melissa-late']).rule, 'time_window');
  assert.equal(conflictBetween(f['fire-ca-1'], f['quake-chile']).rule, 'time_window');
  assert.equal(conflictBetween(f['quake-chile'], f['quake-japan-news'], 30).rule, 'magnitude');
  assert.equal(conflictBetween(f['melissa-noaa'], f['melissa-press']), null);
  // "National Hurricane Center" is an institution, not a storm called "Center".
  assert.deepEqual(f['erin'].storms, ['erin']);
  assert.deepEqual(f['erin'].institutions, ['nhc']);
  assert.deepEqual(f['quake-japan-news'].magnitudes, [7.1]);
  assert.deepEqual(f['fire-ca-1'].places, ['california']);
  // "South America" is not the United States, "Indian Ocean" is not India.
  assert.deepEqual(itemFeatures({ id: 'x', title: 'Drought in South America and the Indian Ocean' }).places, ['indian_ocean', 'south_america']);
});

test('086: deterministic regardless of input order; no dates still works', () => {
  const a = clusterNewsItems(items);
  const b = clusterNewsItems([...items].reverse());
  assert.deepEqual(b, a);
  const undated = clusterNewsItems(items.map(({ publishedAt, ...rest }) => rest).filter((i) => i.id.startsWith('melissa-n')));
  assert.equal(undated.length, 1);
  assert.equal(undated[0].firstPublishedAt, null);
  assert.equal(CLUSTERING_VERSION, 'cluster-086-v2');
  assert.deepEqual(clusterNewsItems([]), []);
});

test('096: the same named storm over different places stays one cluster', () => {
  const clusters = clusterNewsItems([
    { id: 'a', title: 'Hurricane Lior makes landfall in Cuba', publishedAt: '2026-12-09T06:00:00Z' },
    { id: 'b', title: 'Hurricane Lior brings storm surge to Florida', publishedAt: '2026-12-10T02:00:00Z' },
    { id: 'c', title: 'Hurricane Mira strengthens near Florida', publishedAt: '2026-12-10T04:00:00Z' },
  ]);
  const lior = clusters.find((c) => c.members.some((m) => m.id === 'a'));
  assert.deepEqual(lior.members.map((m) => m.id).sort(), ['a', 'b']);
  assert.equal(clusters.length, 2);
});
