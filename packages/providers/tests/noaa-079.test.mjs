import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSourceInput } from '@bluedotatlas/core/sources';
import { FeedError, parseFeed } from '../dist/rss/index.js';
import {
  builtInSourceByAdapter,
  builtInSources,
  fetchBuiltInSource,
  filterByTopic,
  noaaGfdlNewsSource,
  noaaOceanFactsSource,
  sourceTopics,
} from '../dist/sources/index.js';

// Trimmed copies of the real feeds of 13.12.2026 (three items each, texts shortened, no media).
const read = (name) => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
const oceanXml = read('noaa-ocean-facts-2026-12-13.xml');
const gfdlXml = read('noaa-gfdl-news-2026-12-13.xml');
const ocean = builtInSourceByAdapter('noaa-ocean-facts');
const gfdl = builtInSourceByAdapter('noaa-gfdl-news');

function items(source, xml) {
  return source.map(parseFeed(xml, source.baseUrl).entries);
}

test('079: two NOAA sub-areas with their own source IDs and topics', () => {
  assert.equal(ocean.topic, 'ocean');
  assert.equal(gfdl.topic, 'climate');
  assert.notEqual(ocean.adapter, gfdl.adapter);
  const ids = builtInSources.map((s) => s.adapter);
  assert.equal(new Set(ids).size, ids.length, 'source IDs are unique');
  for (const s of builtInSources) {
    assert.ok(sourceTopics.includes(s.topic), s.adapter);
    assert.ok(s.hosts.every((h) => new URL(s.baseUrl).hostname === h), 'feed lives on its vetted host');
    const { name, kind, baseUrl, fetchIntervalMinutes, usageTerms } = s;
    assert.equal(parseSourceInput({ name, kind, baseUrl, fetchIntervalMinutes, usageTerms }).baseUrl, baseUrl);
  }
});

test('079: Ocean Facts entries are mapped (ocean) with original link and date', () => {
  const { items: list, filteredOut } = items(ocean, oceanXml);
  assert.equal(filteredOut, 0);
  assert.equal(list.length, 3);
  assert.deepEqual(
    { ...list[0], dedupeKey: undefined, summary: undefined },
    {
      sourceAdapter: 'noaa-ocean-facts',
      topic: 'ocean',
      dedupeKey: undefined,
      title: 'What is a Kelvin wave?',
      url: 'https://oceanservice.noaa.gov/facts/kelvin-waves.html',
      publishedAt: '2026-10-09T06:00:00.000Z',
      author: null,
      summary: undefined,
      credit: 'NOAA National Ocean Service',
      guid: '99a8AD98-9C33-4556-A449-F63353B670EB',
      updatedAt: null,
      language: 'en',
    },
  );
  assert.match(list[0].summary, /^Kelvin waves are slow-moving/);
  for (const i of list) assert.match(i.url, /^https:\/\/oceanservice\.noaa\.gov\/facts\/.+/);
});

test('079: GFDL news entries are mapped (climate) and keep their own source ID', () => {
  const { items: list } = items(gfdl, gfdlXml);
  assert.equal(list.length, 3);
  assert.equal(list[0].title, 'In Memoriam – Dr. Venkatachalam “Ram” Ramaswamy');
  assert.equal(list[0].url, 'https://www.gfdl.noaa.gov/news/in-memoriam-dr-venkatachalam-ram-ramaswamy/');
  assert.equal(list[0].publishedAt, '2026-07-30T16:46:12.000Z');
  assert.equal(list[0].author, 'Jason Alvich');
  for (const i of list) {
    assert.equal(i.sourceAdapter, 'noaa-gfdl-news');
    assert.equal(i.topic, 'climate');
    assert.equal(i.credit, 'NOAA Geophysical Fluid Dynamics Laboratory');
  }
});

test('079: entries are filterable by topic and never mixed between NOAA feeds', () => {
  const all = [...items(ocean, oceanXml).items, ...items(gfdl, gfdlXml).items];
  const oceanOnly = filterByTopic(all, 'ocean');
  const climateOnly = filterByTopic(all, 'climate');
  assert.equal(oceanOnly.length, 3);
  assert.equal(climateOnly.length, 3);
  assert.ok(oceanOnly.every((i) => i.sourceAdapter === 'noaa-ocean-facts'));
  assert.ok(climateOnly.every((i) => i.sourceAdapter === 'noaa-gfdl-news'));
  assert.deepEqual(filterByTopic(all, 'weather'), []);
  assert.deepEqual(filterByTopic(all, 'ocean', ['noaa-gfdl-news']), []);
  // no entry appears in both feeds' results
  const keys = new Set(oceanOnly.map((i) => i.dedupeKey));
  assert.ok(climateOnly.every((i) => !keys.has(i.dedupeKey)));
  // feeding one source's XML to the other adapter yields nothing (page prefixes differ)
  assert.equal(gfdl.map(parseFeed(oceanXml, gfdl.baseUrl).entries).items.length, 0);
  assert.equal(ocean.map(parseFeed(gfdlXml, ocean.baseUrl).entries).items.length, 0);
});

test('079: each NOAA fetch stays on its own host', async () => {
  const toOther = async () =>
    new Response(null, { status: 301, headers: { Location: 'https://www.gfdl.noaa.gov/news/feed/' } });
  await assert.rejects(fetchBuiltInSource(ocean, { fetchImpl: toOther }), (e) => e instanceof FeedError && e.code === 'url_refused');
  const ok = async () => new Response(gfdlXml, { headers: { 'Content-Type': 'application/rss+xml; charset=UTF-8' } });
  const r = await fetchBuiltInSource(gfdl, { fetchImpl: ok });
  assert.equal(r.items.length, 3);
  assert.equal(noaaGfdlNewsSource.baseUrl, 'https://www.gfdl.noaa.gov/news/feed/');
  assert.equal(noaaOceanFactsSource.baseUrl, 'https://oceanservice.noaa.gov/rss/oceanfacts.xml');
});
