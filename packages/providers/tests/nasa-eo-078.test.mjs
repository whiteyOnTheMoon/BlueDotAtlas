import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSourceInput } from '@bluedotatlas/core/sources';
import { FeedError, parseFeed } from '../dist/rss/index.js';
import {
  builtInSourceByAdapter,
  builtInSourceFor,
  builtInSources,
  fetchBuiltInSource,
  isEarthObservatoryUrl,
  mapNasaEoEntries,
  NASA_EO_FEED_URL,
  nasaEarthObservatorySource,
} from '../dist/sources/index.js';

// Trimmed copy of the real feed of 13.12.2026 (structure, attribute defect and three items kept;
// long texts shortened, no media).
const fixture = readFileSync(new URL('./fixtures/nasa-eo-2026-12-13.xml', import.meta.url), 'utf8');

test('078: field mapping keeps only Earth Observatory entries and the needed metadata', () => {
  const feed = parseFeed(fixture, 'https://science.nasa.gov/feed/?science_org=19791%2C22453');
  assert.deepEqual(feed.repairs, ['attribute_spacing']);
  assert.equal(feed.entries.length, 3);
  const { items, filteredOut } = mapNasaEoEntries(feed.entries);
  assert.equal(filteredOut, 1, 'the Europa Clipper article is not Earth Observatory');
  assert.deepEqual(items[0], {
    sourceAdapter: 'nasa-earth-observatory',
    topic: 'earth',
    dedupeKey: feed.entries[0].dedupeKey,
    title: 'Twin Cyclones, Opposite Spin',
    url: 'https://science.nasa.gov/earth/earth-observatory/twin-cyclones-opposite-spin/',
    publishedAt: '2026-12-11T05:00:00.000Z',
    author: 'Michala Garrison',
    summary:
      'Separated by the equator, tropical cyclones Kaani and Bertrand spun over the Indian Ocean as near-mirror images.',
    credit: 'NASA Earth Observatory',
    guid: 'https://science.nasa.gov/?p=1536587',
    updatedAt: null,
    language: 'en-us',
  });
  assert.equal(items[1].publishedAt, '2026-12-10T05:01:00.000Z');
  for (const item of items) {
    assert.ok(isEarthObservatoryUrl(item.url));
    assert.ok(!/appeared first on/.test(item.summary ?? ''));
  }
  assert.equal(isEarthObservatoryUrl('https://science.nasa.gov/earth/earth-observatory/'), false);
  assert.equal(isEarthObservatoryUrl('https://science.nasa.gov/missions/x/'), false);
});

test('078: the built-in definition is a valid source and is found by address or adapter', () => {
  const { adapter, name, kind, baseUrl, fetchIntervalMinutes, usageTerms } = nasaEarthObservatorySource;
  assert.equal(adapter, 'nasa-earth-observatory');
  const parsed = parseSourceInput({ name, kind, baseUrl, fetchIntervalMinutes, usageTerms });
  assert.equal(parsed.baseUrl, NASA_EO_FEED_URL);
  assert.equal(parsed.active, false, 'added inactive; the operator activates it');
  assert.match(usageTerms, /NASA Earth Observatory/);
  assert.equal(builtInSourceFor(NASA_EO_FEED_URL)?.adapter, 'nasa-earth-observatory');
  assert.equal(builtInSourceFor(NASA_EO_FEED_URL + '?x=1'), null, 'only the exact vetted address');
  assert.equal(builtInSourceByAdapter('nasa-earth-observatory'), builtInSources[0]);
  assert.equal(builtInSourceByAdapter('other'), null);
});

test('078: the built-in fetch follows the official redirect but never leaves the vetted host', async () => {
  const calls = [];
  const official = async (url, init) => {
    calls.push({ url, ifNoneMatch: init.headers['If-None-Match'] ?? null });
    if (url === NASA_EO_FEED_URL)
      return new Response(null, { status: 301, headers: { Location: 'https://science.nasa.gov/feed/?science_org=19791%2C22453' } });
    return new Response(fixture, {
      headers: { 'Content-Type': 'application/rss+xml; charset=UTF-8', ETag: '"eo1"', 'Last-Modified': 'Sun, 13 Dec 2026 05:05:18 GMT' },
    });
  };
  const result = await fetchBuiltInSource(builtInSources[0], { fetchImpl: official, etag: '"old"' });
  assert.equal(result.status, 'ok');
  assert.equal(result.finalUrl, 'https://science.nasa.gov/feed/?science_org=19791%2C22453');
  assert.equal(result.items.length, 2);
  assert.equal(result.filteredOut, 1);
  assert.equal(result.etag, '"eo1"');
  assert.deepEqual(result.repairs, ['attribute_spacing']);
  assert.deepEqual(calls.map((c) => c.ifNoneMatch), ['"old"', null], 'validators only on the first request');

  const offHost = async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/feed' } });
  await assert.rejects(fetchBuiltInSource(builtInSources[0], { fetchImpl: offHost }), (e) => e instanceof FeedError && e.code === 'url_refused');
  const notModified = async () => new Response(null, { status: 304 });
  assert.deepEqual((await fetchBuiltInSource(builtInSources[0], { fetchImpl: notModified, etag: '"eo1"' })).items, []);
});
