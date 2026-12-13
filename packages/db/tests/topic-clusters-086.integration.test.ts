import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  deleteSource,
  getTopicCluster,
  listTopicClusters,
  migrateDatabase,
  openDatabase,
  rebuildTopicClusters,
  type IngestEntry,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

test('086: rebuild groups the same event across sources and keeps other events apart', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const ingest = async (name: string, items: [string, string, string, number][]) => {
      const source = await createSource(conn, {
        name: 'Cluster 086 ' + name + ' ' + tag,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/086/' + tag + '/' + name + '.xml',
        fetchIntervalMinutes: 15,
        active: true,
        usageTerms: 'Synthetic 086 source.',
      });
      const claim = await claimDueSource(conn, 30_000);
      assert.equal(claim?.sourceId, source.id);
      const entries: IngestEntry[] = items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/086/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary,
        author: null,
        publishedAt: hoursAgo(h),
      }));
      await completeSourceFetch(conn, claim!, {
        worker: 'qa-086',
        startedAt: new Date(),
        durationMs: 4,
        outcome: 'ok',
        feedFormat: 'rss2',
        entries,
      });
      await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
      return source;
    };
    // Synthetic texts. The tag in every title keeps these items apart from other test data.
    const noaa = await ingest('noaa', [
      [
        'melissa-a',
        'Hurricane Zelda strengthens south of Jamaica',
        'NOAA hurricane hunters measured extreme winds as Zelda crawls toward Jamaica.',
        50,
      ],
      [
        'erin',
        'Hurricane Quill forms in the open Atlantic',
        'Quill is expected to stay far from land, the National Hurricane Center says.',
        46,
      ],
    ]);
    const nasa = await ingest('nasa', [
      [
        'melissa-b',
        'Satellites watch Zelda make landfall in Jamaica',
        'NASA instruments tracked the eye of Hurricane Zelda as it crossed Jamaica.',
        30,
      ],
      [
        'quake',
        'M 7.1 earthquake off northern Japan',
        'Earthquake of magnitude 7.1 off the coast of Japan.',
        20,
      ],
    ]);
    const usgs = await ingest('usgs', [
      [
        'quake-2',
        'Strong 7.1-magnitude earthquake shakes northern Japan',
        'The USGS recorded strong shaking in Japan.',
        18,
      ],
      [
        'chile',
        'M 6.4 earthquake strikes northern Chile',
        'A magnitude 6.4 earthquake struck near Chile.',
        19,
      ],
    ]);

    // Two rebuilds at once are serialised, not interleaved.
    const [first, second] = await Promise.all([
      rebuildTopicClusters(conn),
      rebuildTopicClusters(conn),
    ]);
    assert.equal(first.clusters, second.clusters);
    assert.equal(first.algorithmVersion, 'cluster-086-v1');

    const ours = (await listTopicClusters(conn, { limit: 200 })).filter((c) =>
      c.members.some((m) => m.title.endsWith('[' + tag + ']')),
    );
    const groups = ours
      .map((c) =>
        c.members
          .map((m) => m.originalUrl.split('/').pop())
          .sort()
          .join('+'),
      )
      .sort();
    assert.deepEqual(groups, ['chile', 'erin', 'melissa-a+melissa-b', 'quake+quake-2']);

    const zelda = ours.find((c) => c.namedEvent === 'storm:zelda')!;
    assert.equal(zelda.itemCount, 2);
    assert.equal(zelda.sourceCount, 2);
    assert.equal(zelda.label, 'Tropical cyclone Zelda');
    assert.deepEqual(zelda.places, ['jamaica']);
    const linked = zelda.members.find((m) => m.linkedTo)!;
    assert.ok(linked.reasons.includes('same named storm: Zelda'), linked.reasons.join(' | '));
    assert.ok(linked.score > 0.5 && linked.score <= 1);
    assert.equal(zelda.members[0]!.sourceName, 'Cluster 086 noaa ' + tag);
    const quake = ours.find((c) => c.namedEvent === 'M7.1')!;
    assert.equal(quake.sourceCount, 2);
    assert.ok(quake.keptApartFrom.length >= 1, 'the Chile quake is a documented near miss');

    const multi = await listTopicClusters(conn, { minItems: 2, limit: 200 });
    assert.ok(multi.every((c) => c.itemCount >= 2));
    assert.deepEqual(await getTopicCluster(conn, zelda.id), zelda);

    // Rebuilding again yields the same keys (stable for links and later snapshots).
    await rebuildTopicClusters(conn);
    const again = (await listTopicClusters(conn, { limit: 200 })).map((c) => c.key);
    for (const c of ours) assert.ok(again.includes(c.key), c.key);

    // Items of a deleted source vanish from their cluster immediately.
    await deleteSource(conn, nasa.id);
    const zeldaAfter = (await listTopicClusters(conn, { limit: 200 })).find(
      (c) => c.key === zelda.key,
    )!;
    assert.equal(zeldaAfter.itemCount, 1);
    void noaa;
    void usgs;
  } finally {
    await conn.pool.end();
  }
});
