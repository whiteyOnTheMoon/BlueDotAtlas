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

test('087: two reposts of one NASA release do not raise the confirmation count', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const release =
      'NASA satellites measured record rainfall as Hurricane Wenzel stalled over Jamaica, dropping more than 600 millimetres in two days across the Blue Mountains.';
    const add = async (
      name: string,
      link: string,
      title: string,
      summary: string,
      h: number,
      credit: string | null = null,
    ) => {
      const source = await createSource(conn, {
        name: 'Independence 087 ' + name + ' ' + tag,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/087/' + tag + '/' + name + '.xml',
        fetchIntervalMinutes: 15,
        active: true,
        usageTerms: 'Synthetic 087 source.',
      });
      const claim = await claimDueSource(conn, 30_000);
      assert.equal(claim?.sourceId, source.id);
      await completeSourceFetch(conn, claim!, {
        worker: 'qa-087',
        startedAt: new Date(),
        durationMs: 3,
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
            credit,
          },
        ],
      });
      await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    };
    await add(
      'nasa',
      'https://science.nasa.gov/earth/wenzel-rain-',
      'Wenzel soaks Jamaica',
      release,
      30,
      'NASA Earth Observatory',
    );
    await add(
      'blog',
      'https://blog.example.org/wenzel-',
      'Record rain from Hurricane Wenzel in Jamaica',
      'According to NASA, ' + release,
      26,
    );
    await add(
      'news',
      'https://news.example.org/wenzel-',
      'Hurricane Wenzel: 600 mm of rain in Jamaica',
      'NASA said its satellites measured record rainfall as Hurricane Wenzel stalled over Jamaica.',
      24,
    );
    await add(
      'local',
      'https://kingston.example.org/wenzel-',
      'Hurricane Wenzel tears roofs off across Jamaica',
      'Our reporters saw widespread damage in Kingston after Hurricane Wenzel.',
      20,
    );

    await rebuildTopicClusters(conn);
    const cluster = (await listTopicClusters(conn, { minItems: 2, limit: 200 })).find(
      (c) =>
        c.namedEvent === 'storm:wenzel' && c.members.some((m) => m.title.endsWith('[' + tag + ']')),
    );
    assert.ok(cluster, 'the four reports form one event cluster');
    assert.equal(cluster.itemCount, 4);
    assert.equal(cluster.sourceCount, 4, 'four sources ...');
    assert.equal(cluster.independentOrigins, 2, '... but only two independent origins');
    assert.equal(cluster.independence.dependentReports, 2);
    const nasa = cluster.independence.origins.find((o) => o.originator === 'nasa')!;
    assert.equal(nasa.members.length, 3);
    assert.deepEqual(nasa.members.map((m) => m.relation).sort(), [
      'citation',
      'citation',
      'original',
    ]);
    const nasaItem = cluster.members.find((m) => m.sourceName.startsWith('Independence 087 nasa'))!;
    assert.equal(nasa.canonicalId, nasaItem.newsItemId);
    // Summaries and credits feed the report but are not repeated in the member list.
    assert.equal('summary' in cluster.members[0]!, false);
    assert.deepEqual(await getTopicCluster(conn, cluster.id), cluster);
  } finally {
    await conn.pool.end();
  }
});
