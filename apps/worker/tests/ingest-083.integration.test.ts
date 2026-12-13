import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  countSourceEntries,
  createSource,
  listFetchRuns,
  migrateDatabase,
  openDatabase,
} from '../../../packages/db/src/index.js';
import { fetchClaimedSource, runIngestionTick, type SourceFetcher } from '../src/ingest-083.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(dbUrl.hostname) || dbUrl.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');

test('083 worker: two parallel ingestion workers import every entry once and honour limits', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const s = await createSource(conn, {
        name: 'Worker 083 ' + tag + ' #' + i,
        kind: i === 7 ? 'api' : 'rss',
        baseUrl:
          i === 7 ? 'https://api.example.org/083' : 'https://feeds.example.org/' + tag + '/' + i,
        ...(i === 7 ? { apiKeyRef: 'BDA_SOURCE_QA083_KEY' } : {}),
        active: true,
        fetchIntervalMinutes: 30,
        usageTerms: 'Synthetic 083 worker source.',
      });
      ids.push(s.id);
    }
    let concurrent = 0;
    let peak = 0;
    // Every worker sees the same feed content; source #6 fails with a rate limit.
    const fake: SourceFetcher = async (claim) => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      await new Promise((r) => setTimeout(r, 10 + Math.random() * 30));
      concurrent--;
      if (claim.kind === 'api') return fetchClaimedSource(claim);
      if (claim.name.endsWith('#6')) {
        return {
          outcome: 'failed',
          errorCode: 'rate_limited',
          httpStatus: 429,
          retryAfterSeconds: 7200,
        };
      }
      return {
        outcome: 'ok',
        httpStatus: 200,
        feedFormat: 'rss2',
        entries: Array.from({ length: 30 }, (_, i) => ({
          dedupeKey: key(tag + ':' + i),
          url: 'https://feeds.example.org/item/' + i,
          title: 'Shared item ' + i,
          summary: null,
          author: null,
          publishedAt: null,
        })),
      };
    };
    const [a, b] = await Promise.all([
      runIngestionTick(conn, { worker: 'worker-a', fetchSource: fake, maxSources: 5 }),
      runIngestionTick(conn, { worker: 'worker-b', fetchSource: fake, maxSources: 5 }),
    ]);
    const handled = [...a, ...b];
    assert.ok(a.length <= 5 && b.length <= 5, 'per-tick limit');
    assert.equal(handled.length, 8, 'all due sources handled once');
    assert.equal(new Set(handled.map((r) => r.sourceId)).size, 8, 'no source handled twice');
    assert.ok(handled.every((r) => r.recorded));
    assert.ok(peak <= 2, 'at most one fetch at a time per worker');
    for (const [i, id] of ids.entries()) {
      const runs = await listFetchRuns(conn, id);
      assert.equal(runs.length, 1);
      const expected = i === 7 ? 'skipped' : i === 6 ? 'failed' : 'ok';
      assert.equal(runs[0]!.outcome, expected, 'source #' + i);
      assert.equal(await countSourceEntries(conn, id), expected === 'ok' ? 30 : 0);
    }
    const api = (await listFetchRuns(conn, ids[7]!))[0]!;
    assert.equal(api.errorCode, 'no_ingest_adapter');
    const limited = await conn.pool.query(
      `SELECT failure_count, last_error_code, extract(epoch from next_fetch_at - NOW()) / 60 AS minutes FROM news_sources WHERE id = $1`,
      [ids[6]],
    );
    assert.equal(limited.rows[0].failure_count, 1);
    assert.equal(limited.rows[0].last_error_code, 'rate_limited');
    assert.ok(Math.abs(limited.rows[0].minutes - 120) < 2, 'Retry-After 2 h respected');
    // A second round finds nothing due: polling is bounded by the interval.
    const again = await Promise.all([
      runIngestionTick(conn, { worker: 'worker-a', fetchSource: fake }),
      runIngestionTick(conn, { worker: 'worker-b', fetchSource: fake }),
    ]);
    assert.deepEqual(again, [[], []]);
  } finally {
    await conn.pool.end();
  }
});

test('083 worker: a fetcher that throws is recorded as internal_error and does not stop the tick', async () => {
  const conn = openDatabase();
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    for (let i = 0; i < 2; i++) {
      await createSource(conn, {
        name: 'Worker 083 throw ' + tag + ' #' + i,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/throw/' + tag + '/' + i,
        active: true,
        usageTerms: 'Synthetic 083 worker source.',
      });
    }
    const results = await runIngestionTick(conn, {
      worker: 'worker-c',
      fetchSource: async () => {
        throw new Error('boom https://secret.example/?token=x');
      },
    });
    assert.equal(results.length, 2);
    for (const r of results) {
      assert.equal(r.outcome, 'failed');
      const [run] = await listFetchRuns(conn, r.sourceId);
      assert.equal(run!.errorCode, 'internal_error');
      assert.ok(!JSON.stringify(run).includes('secret'));
    }
  } finally {
    await conn.pool.end();
  }
});
