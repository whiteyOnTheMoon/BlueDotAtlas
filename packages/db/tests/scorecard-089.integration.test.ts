import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  getTopicCluster,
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

test('089: every topic carries a scorecard with partial scores and warnings; sort by score', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    // Only this test's topics are considered: older test data stays, but is filtered below.
    await conn.pool.query('UPDATE news_sources SET active = false');
    const add = async (name: string, link: string, title: string, summary: string, h: number) => {
      const source = await createSource(conn, {
        name: 'Scorecard 089 ' + name + ' ' + tag,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/089/' + tag + '/' + name + '.xml',
        fetchIntervalMinutes: 15,
        active: true,
        usageTerms: 'Synthetic 089 source.',
      });
      const claim = await claimDueSource(conn, 30_000);
      assert.equal(claim?.sourceId, source.id);
      await completeSourceFetch(conn, claim!, {
        worker: 'qa-089',
        startedAt: new Date(),
        durationMs: 2,
        outcome: 'ok',
        feedFormat: 'rss2',
        entries: [
          {
            dedupeKey: key(tag + name),
            url: link + tag,
            title: title + ' [' + tag + ']',
            summary,
            author: null,
            publishedAt: hoursAgo(h),
          },
        ],
      });
      await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    };
    // Synthetic texts. A well-sourced storm (3 independent origins) and a thin local item.
    await add(
      'noaa',
      'https://www.noaa.gov/news/sabine-',
      'Hurricane Sabine nears the Bahamas',
      'NOAA hurricane hunters measured a central pressure of 930 hPa.',
      40,
    );
    await add(
      'nasa',
      'https://science.nasa.gov/earth/sabine-',
      'Satellites track Hurricane Sabine over the Bahamas',
      'NASA satellite data show warm water fuelling the storm.',
      30,
    );
    await add(
      'local',
      'https://nassau.example.org/sabine-',
      'Hurricane Sabine: Bahamas prepare shelters',
      'Residents in Nassau boarded up windows.',
      20,
    );
    await add(
      'thin',
      'https://blog.example.org/odd-',
      'Strange lights reported over the hills',
      'A blogger posted photos of unusual lights.',
      10,
    );
    await rebuildTopicClusters(conn);

    const mine = (await listTopicClusters(conn, { limit: 200, sort: 'score' })).filter((c) =>
      c.members.some((m) => m.title.endsWith('[' + tag + ']')),
    );
    assert.equal(mine.length, 2);
    const [storm, thin] = mine;
    assert.equal(storm!.namedEvent, 'storm:sabine', 'better topic sorts first');
    assert.ok(storm!.scorecard.overall > thin!.scorecard.overall);
    assert.equal(storm!.independentOrigins, 3);
    for (const card of [storm!.scorecard, thin!.scorecard]) {
      assert.equal(card.version, 'scorecard-089-v1');
      assert.equal(card.criteria.length, 6);
      assert.ok(card.criteria.every((c) => c.reasons.length > 0));
      assert.match(card.disclaimer, /not a measure of truth/);
    }
    assert.ok(storm!.scorecard.dataCandidates.includes('NHC best track (HURDAT2)'));
    assert.deepEqual(storm!.scorecard.criteria.find((c) => c.id === 'sources')!.reasons, [
      '3 independent origins from 3 reports',
      '2 from a scientific institution',
    ]);
    assert.equal(thin!.scorecard.recommendation, 'weak');
    assert.ok(
      thin!.scorecard.warnings.some((w) => w.code === 'single_origin' && w.severity === 'serious'),
    );
    assert.ok(thin!.scorecard.warnings.some((w) => w.code === 'no_dataset'));
    // Detail and list agree.
    assert.deepEqual((await getTopicCluster(conn, storm!.id))!.scorecard, storm!.scorecard);
    // Score order pages after sorting.
    const all = await listTopicClusters(conn, { limit: 200, sort: 'score' });
    const second = await listTopicClusters(conn, { limit: 1, offset: 1, sort: 'score' });
    assert.equal(second[0]!.key, all[1]!.key);
  } finally {
    await conn.pool.end();
  }
});
