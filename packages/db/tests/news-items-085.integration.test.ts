import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  deleteSource,
  getNewsItem,
  listNewsItems,
  migrateDatabase,
  openDatabase,
  type IngestEntry,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');

test('085: news items keep provenance, first/last run and are hidden with their source', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const source = await createSource(conn, {
      name: 'News 085 ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/085/' + tag + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic 085 source.',
    });
    const entry = (updatedAt: string | null): IngestEntry => ({
      dedupeKey: key(tag + 'a'),
      url: 'https://feeds.example.org/085/article-a',
      title: 'Synthetic article A',
      summary: 'Short feed summary.',
      author: 'Desk',
      publishedAt: '2026-12-10T08:00:00.000Z',
      guid: 'urn:synthetic:085:a',
      updatedAt,
      language: 'en-us',
      credit: 'Synthetic Publisher',
    });

    const fetchOnce = async (worker: string, entries: IngestEntry[]) => {
      const claim = await claimDueSource(conn, 30_000);
      assert.ok(claim && claim.sourceId === source.id);
      const record = await completeSourceFetch(conn, claim, {
        worker,
        startedAt: new Date(),
        durationMs: 5,
        outcome: 'ok',
        feedFormat: 'atom',
        entries,
      });
      assert.equal(record.recorded, true);
      await conn.pool.query('UPDATE news_sources SET next_fetch_at = NOW() WHERE id = $1', [
        source.id,
      ]);
      return record;
    };

    const first = await fetchOnce('worker-085-a', [entry(null)]);
    assert.equal(first.entriesNew, 1);
    const [item] = await listNewsItems(conn, { sourceId: source.id });
    assert.ok(item);
    assert.equal(item.originalUrl, 'https://feeds.example.org/085/article-a');
    assert.equal(item.language, 'en-us');
    assert.equal(item.credit, 'Synthetic Publisher');
    assert.equal(item.contentAccess, 'metadata_only');
    assert.equal(item.provenance.publisherId, 'urn:synthetic:085:a');
    assert.equal(item.provenance.sourceName, 'News 085 ' + tag);
    assert.equal(item.provenance.feedUrl, source.baseUrl);
    assert.equal(item.provenance.firstFetchedBy, 'worker-085-a');
    assert.ok(item.provenance.firstRunId);
    assert.equal(item.provenance.lastRunId, item.provenance.firstRunId);

    // Seen again by a later run: first-seen stays, last-seen/run move, update time is kept.
    const second = await fetchOnce('worker-085-b', [entry('2026-12-11T09:30:00.000Z')]);
    assert.equal(second.entriesNew, 0);
    const again = await getNewsItem(conn, item.id);
    assert.ok(again);
    assert.equal(again.provenance.firstRunId, item.provenance.firstRunId);
    assert.equal(again.provenance.firstFetchedBy, 'worker-085-a');
    assert.notEqual(again.provenance.lastRunId, item.provenance.firstRunId);
    assert.ok(again.provenance.lastSeenAt >= item.provenance.lastSeenAt);
    assert.equal(again.updatedAt, '2026-12-11T09:30:00.000Z');
    assert.equal(again.title, 'Synthetic article A', 'the first import is not rewritten');

    // Invalid language tags are dropped, not stored.
    await fetchOnce('worker-085-a', [
      { ...entry(null), dedupeKey: key(tag + 'b'), guid: null, language: 'not a tag!' },
    ]);
    const all = await listNewsItems(conn, { sourceId: source.id });
    assert.equal(all.length, 2);
    assert.equal(all.find((n) => n.id !== item.id)?.language, null);

    // Only metadata is ever stored.
    await assert.rejects(
      conn.pool.query("UPDATE source_entries SET content_access = 'full_text' WHERE id = $1", [
        item.id,
      ]),
    );

    await deleteSource(conn, source.id);
    assert.equal(await getNewsItem(conn, item.id), null);
    assert.equal((await listNewsItems(conn, { sourceId: source.id })).length, 0);
  } finally {
    await conn.pool.end();
  }
});
