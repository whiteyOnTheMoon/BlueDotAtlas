import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attributions,
  canonicalLink,
  fragmentOverlap,
  INDEPENDENCE_VERSION,
  sourceIndependence,
} from '../dist/independence.js';

// Synthetic texts written for this test.
const release = 'NASA satellites measured record rainfall as Hurricane Zelda stalled over Jamaica, dropping more than 600 millimetres in two days across the Blue Mountains.';
const items = [
  { id: 'nasa', sourceId: 's-nasa', sourceName: 'NASA Earth Observatory', credit: 'NASA Earth Observatory', url: 'https://science.nasa.gov/earth/zelda-rainfall/', publishedAt: '2026-10-28T10:00:00Z', title: 'Zelda soaks Jamaica', summary: release },
  { id: 'repost-1', sourceId: 's-blog-a', sourceName: 'Weather Blog A', url: 'https://blog-a.example.org/2026/10/zelda?utm_source=rss', publishedAt: '2026-10-28T14:00:00Z', title: 'Record rain from Zelda', summary: 'According to NASA, ' + release },
  { id: 'repost-2', sourceId: 's-news-b', sourceName: 'News Site B', url: 'https://news-b.example.org/world/zelda-rain', publishedAt: '2026-10-28T16:00:00Z', title: 'Hurricane Zelda: 600 mm of rain', summary: 'NASA said its satellites measured record rainfall as Hurricane Zelda stalled over Jamaica.' },
  { id: 'noaa', sourceId: 's-noaa', sourceName: 'NOAA', credit: 'NOAA', url: 'https://www.noaa.gov/news/zelda-recon', publishedAt: '2026-10-28T09:00:00Z', title: 'Hurricane hunters fly into Zelda', summary: 'Reconnaissance aircraft found a central pressure of 902 hPa in the eye of Zelda south of Jamaica.' },
  { id: 'noaa-update', sourceId: 's-noaa', sourceName: 'NOAA', credit: 'NOAA', url: 'https://www.noaa.gov/news/zelda-update-2', publishedAt: '2026-10-29T09:00:00Z', title: 'Zelda weakens over Cuba', summary: 'Zelda weakened to Category 3 after crossing eastern Cuba.' },
  { id: 'local', sourceId: 's-local', sourceName: 'Kingston Local Desk', url: 'https://kingston.example.org/zelda-damage', publishedAt: '2026-10-29T12:00:00Z', title: 'Roofs torn off across Kingston', summary: 'Our reporters saw widespread damage in the capital after the storm.' },
];

test('087: two reposts of one NASA release do not raise the confirmation count', () => {
  const report = sourceIndependence(items);
  assert.equal(report.version, INDEPENDENCE_VERSION);
  assert.equal(report.reports, 6);
  assert.equal(report.independentOrigins, 3, JSON.stringify(report.origins, null, 1));
  assert.equal(report.dependentReports, 3);
  const nasa = report.origins.find((o) => o.canonicalId === 'nasa');
  assert.equal(nasa.originator, 'nasa');
  assert.deepEqual(nasa.members.map((m) => [m.id, m.relation]).sort(), [
    ['nasa', 'original'],
    ['repost-1', 'citation'],
    ['repost-2', 'citation'],
  ]);
  const r1 = nasa.members.find((m) => m.id === 'repost-1');
  assert.equal(r1.tiedTo, 'nasa');
  assert.ok(r1.evidence.some((e) => e.includes('attributes its content to NASA')));
  assert.ok(r1.evidence.some((e) => /shares \d+ % of text fragments/.test(e)));
  const noaa = report.origins.find((o) => o.canonicalId === 'noaa');
  assert.deepEqual(noaa.members.map((m) => m.relation), ['original', 'same_publisher']);
  assert.equal(noaa.members[1].evidence[0], 'same publisher: NOAA');
  const local = report.origins.find((o) => o.canonicalId === 'local');
  assert.equal(local.members.length, 1);
  assert.equal(local.originator, null);
});

test('087: reposts of an absent originator, copied text and same links count once', () => {
  const absent = sourceIndependence([
    { id: 'a', sourceId: 's1', url: 'https://a.example.org/x', publishedAt: '2026-11-01T00:00:00Z', title: 'Quake felt', summary: 'The USGS said a magnitude 6.1 earthquake struck at a depth of 10 kilometres near the coast.' },
    { id: 'b', sourceId: 's2', url: 'https://b.example.org/y', publishedAt: '2026-11-01T01:00:00Z', title: 'Strong quake', summary: 'A magnitude 6.1 earthquake struck at a depth of 10 kilometres near the coast, the USGS said.' },
  ]);
  assert.equal(absent.independentOrigins, 1);
  assert.equal(absent.origins[0].originator, 'usgs');
  assert.ok(absent.origins[0].members[1].evidence[0].startsWith('both attribute to USGS'));

  const copied = sourceIndependence([
    { id: 'c1', sourceId: 's1', url: 'https://c.example.org/1', title: 'Glacier retreat', summary: 'The glacier has lost a third of its mass since 1990 according to new survey results from the alpine monitoring network.' },
    { id: 'c2', sourceId: 's2', url: 'https://d.example.org/2', title: 'Glacier shrinking', summary: 'New data: the glacier has lost a third of its mass since 1990 according to new survey results from the alpine monitoring network.' },
  ]);
  assert.equal(copied.independentOrigins, 1);
  assert.equal(copied.origins[0].members[1].relation, 'repost');

  const sameLink = sourceIndependence([
    { id: 'l1', sourceId: 's1', url: 'https://www.example.org/story/?utm_medium=rss', title: 'One', summary: 'Alpha.' },
    { id: 'l2', sourceId: 's2', url: 'http://example.org/story', title: 'Two', summary: 'Beta.' },
  ]);
  assert.equal(sameLink.independentOrigins, 1);
  assert.equal(sameLink.origins[0].members[1].relation, 'same_link');

  const independent = sourceIndependence([
    { id: 'i1', sourceId: 's1', url: 'https://e.example.org/1', title: 'Flooding in the valley', summary: 'Residents describe water reaching the second floor.' },
    { id: 'i2', sourceId: 's2', url: 'https://f.example.org/2', title: 'River crest recorded', summary: 'Gauges show the river cresting at a record level overnight.' },
  ]);
  assert.equal(independent.independentOrigins, 2);
  assert.deepEqual(sourceIndependence([]).origins, []);
});

test('087: helpers', () => {
  assert.equal(canonicalLink('https://www.Example.org/a/b/?utm_source=x&id=2&fbclid=1'), 'example.org/a/b?id=2');
  assert.equal(canonicalLink('ftp://example.org/x'), null);
  assert.equal(canonicalLink('not a url'), null);
  assert.deepEqual(attributions('According to NASA, the fires grew. NOAA said more rain is coming.'), ['nasa', 'noaa']);
  assert.deepEqual(attributions('Satellites show smoke over Canada.'), []);
  assert.deepEqual(attributions('In a press release, the USGS described the fault.'), ['usgs']);
  assert.equal(fragmentOverlap('one two three four five', 'one two three four six'), 0.5);
  assert.equal(fragmentOverlap('short', 'one two three four'), 0);
});

test('087: order does not change the result', () => {
  assert.deepEqual(sourceIndependence([...items].reverse()), sourceIndependence(items));
});
