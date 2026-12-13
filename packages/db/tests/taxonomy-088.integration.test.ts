import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  listTopicClusters,
  migrateDatabase,
  openDatabase,
  rebuildTopicClusters,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

test('088: topics filter by category and place; map reference is stored', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const source = await createSource(conn, {
      name: 'Taxonomy 088 ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/088/' + tag + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic 088 source.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    const items: [string, string, string, number][] = [
      [
        'storm',
        'Hurricane Ulla brings storm surge to Florida',
        'Thousands evacuated as heavy rain and storm surge hit Tampa.',
        10,
      ],
      [
        'quake',
        'M 6.2 earthquake near Hokkaido, Japan',
        'The fault slipped at a depth of 30 km; epicentre at 42.6°N 143.1°E.',
        12,
      ],
      [
        'bloom',
        'Phytoplankton bloom swirls in the Gulf of Mexico',
        'The Landsat 9 satellite captured marine plankton along the coast.',
        14,
      ],
      [
        'warming',
        'Record warm year driven by greenhouse gas emissions',
        'Global warming pushed temperatures to new highs, the IPCC says.',
        16,
      ],
    ];
    await completeSourceFetch(conn, claim!, {
      worker: 'qa-088',
      startedAt: new Date(),
      durationMs: 2,
      outcome: 'ok',
      feedFormat: 'rss2',
      entries: items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/088/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary,
        author: null,
        publishedAt: hoursAgo(h),
      })),
    });
    await rebuildTopicClusters(conn);
    const mine = async (query: Parameters<typeof listTopicClusters>[1]) =>
      (await listTopicClusters(conn, { ...query, limit: 200 }))
        .filter((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')))
        .map((c) => c.members[0]!.originalUrl.split('/').pop())
        .sort();

    assert.deepEqual(await mine({}), ['bloom', 'quake', 'storm', 'warming']);
    assert.deepEqual(await mine({ category: 'extreme_weather' }), ['storm']);
    assert.deepEqual(await mine({ category: 'geology' }), ['quake']);
    assert.deepEqual(await mine({ category: 'oceans' }), ['bloom']);
    assert.deepEqual(await mine({ category: 'satellites' }), ['bloom']);
    assert.deepEqual(await mine({ category: 'climate_change' }), ['warming']);
    assert.deepEqual(await mine({ category: 'natural_disasters' }), ['quake', 'storm']);
    // Place filter includes everything inside the place.
    assert.deepEqual(await mine({ place: 'florida' }), ['storm']);
    assert.deepEqual(await mine({ place: 'united_states' }), ['storm']);
    assert.deepEqual(await mine({ place: 'atlantic' }), ['bloom']); // Gulf of Mexico ⊂ Atlantic
    assert.deepEqual(await mine({ place: 'asia' }), ['quake']);
    assert.deepEqual(await mine({ place: 'europe' }), []);
    assert.deepEqual(await mine({ category: 'geology', place: 'florida' }), []);

    const all = await listTopicClusters(conn, { limit: 200 });
    const storm = all.find((c) => c.members[0]!.originalUrl.endsWith(tag + '/storm'))!;
    assert.equal(storm.taxonomy.primaryCategory, 'extreme_weather');
    assert.equal(storm.taxonomy.version, 'taxonomy-088-v1');
    assert.deepEqual(storm.taxonomy.point, { lat: 28, lon: -82, source: 'place' });
    assert.equal(storm.taxonomy.places[0]!.iso, 'US-FL');
    const quake = all.find((c) => c.members[0]!.originalUrl.endsWith(tag + '/quake'))!;
    assert.deepEqual(quake.taxonomy.point, { lat: 42.6, lon: 143.1, source: 'text' });
    const warming = all.find((c) => c.members[0]!.originalUrl.endsWith(tag + '/warming'))!;
    assert.equal(warming.taxonomy.point, null, 'no place → no map point');
    assert.ok(warming.taxonomy.categories[0]!.reasons[0]!.startsWith('keywords: '));
  } finally {
    await conn.pool.end();
  }
});
