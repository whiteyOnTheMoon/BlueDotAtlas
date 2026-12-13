import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSourceInput, sourceKinds } from '@bluedotatlas/core/sources';
import { FeedError, parseFeed } from '../dist/rss/index.js';
import {
  builtInSourceByAdapter,
  builtInSourceFor,
  builtInSources,
  fetchBuiltInSource,
  filterByTopic,
  USGS_SIGNIFICANT_FEED_URL,
} from '../dist/sources/index.js';

// Synthetic fixture in the USGS Atom structure; the real feed is checked live in CI (080 script).
const xml = readFileSync(new URL('./fixtures/usgs-significant-synthetic.atom', import.meta.url), 'utf8');
const usgs = builtInSourceByAdapter('usgs-significant-earthquakes');

test('080: USGS source is a vetted built-in with documented terms and a valid register entry', () => {
  assert.ok(usgs);
  assert.equal(builtInSourceFor(USGS_SIGNIFICANT_FEED_URL), usgs);
  assert.equal(usgs.topic, 'earth');
  assert.ok(sourceKinds.includes(usgs.kind));
  assert.deepEqual(usgs.hosts, ['earthquake.usgs.gov']);
  assert.match(usgs.usageTerms, /public domain/);
  assert.match(usgs.usageTerms, /U\.S\. Geological Survey/);
  const { name, kind, baseUrl, fetchIntervalMinutes, usageTerms } = usgs;
  const parsed = parseSourceInput({ name, kind, baseUrl, fetchIntervalMinutes, usageTerms });
  assert.equal(parsed.baseUrl, USGS_SIGNIFICANT_FEED_URL);
  assert.equal(parsed.fetchIntervalMinutes, 60);
  // every built-in has documented usage terms and a unique ID
  const ids = builtInSources.map((s) => s.adapter);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of builtInSources) assert.ok(s.usageTerms.length > 80, s.adapter + ' documents its terms');
});

test('080: Atom entries map to event pages with stable dedupe keys; off-site links are dropped', () => {
  const feed = parseFeed(xml, usgs.baseUrl);
  assert.equal(feed.format, 'atom');
  const { items, filteredOut } = usgs.map(feed.entries);
  assert.equal(filteredOut, 1);
  assert.equal(items.length, 2);
  assert.deepEqual(
    { ...items[0], dedupeKey: undefined },
    {
      sourceAdapter: 'usgs-significant-earthquakes',
      topic: 'earth',
      dedupeKey: undefined,
      title: 'M 6.4 - 50 km S of Testville, Exampleland',
      url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000synth1',
      publishedAt: '2026-12-12T21:04:10.000Z',
      author: null,
      summary: items[0].summary,
      credit: 'U.S. Geological Survey',
      guid: 'urn:earthquake-usgs-gov:us:7000synth1',
      updatedAt: '2026-12-12T21:04:10.000Z',
      language: null,
    },
  );
  assert.match(items[0].summary, /2026-12-12 18:30:00 UTC/);
  assert.match(items[0].summary, /35\.00 km/);
  assert.match(items[0].summary, /10\.000°S 120\.000°E/, 'HTML entities in the summary are decoded');
  assert.doesNotMatch(items[0].summary, /<dl>|<dt>/, 'summary is plain text');
  assert.notEqual(items[0].dedupeKey, items[1].dedupeKey);
  // the same event revised later keeps its dedupe key
  const revised = xml.replace('2026-12-12T21:04:10.123Z', '2026-12-13T07:00:00Z');
  const again = usgs.map(parseFeed(revised, usgs.baseUrl).entries).items;
  assert.equal(again[0].dedupeKey, items[0].dedupeKey);
  assert.equal(again[0].publishedAt, '2026-12-13T07:00:00.000Z');
  assert.deepEqual(filterByTopic(items, 'earth').map((i) => i.sourceAdapter), ['usgs-significant-earthquakes', 'usgs-significant-earthquakes']);
  assert.deepEqual(filterByTopic(items, 'ocean'), []);
});

test('080: USGS fetch accepts the Atom content type and stays on earthquake.usgs.gov', async () => {
  const ok = async (url) => {
    assert.equal(String(url), USGS_SIGNIFICANT_FEED_URL);
    return new Response(xml, { headers: { 'Content-Type': 'application/atom+xml' } });
  };
  const r = await fetchBuiltInSource(usgs, { fetchImpl: ok });
  assert.equal(r.status, 'ok');
  assert.equal(r.items.length, 2);
  for (const target of ['https://www.usgs.gov/feed', 'http://earthquake.usgs.gov/x.atom', 'https://earthquake.usgs.gov:8443/x.atom']) {
    const redirect = async () => new Response(null, { status: 302, headers: { Location: target } });
    await assert.rejects(fetchBuiltInSource(usgs, { fetchImpl: redirect }), (e) => e instanceof FeedError, target);
  }
});
