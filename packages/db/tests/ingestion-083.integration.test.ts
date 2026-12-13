import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  countSourceEntries,
  createSource,
  deleteSource,
  listFetchRuns,
  migrateDatabase,
  openDatabase,
  setSourceActive,
  updateSource,
  type IngestEntry,
  type SourceClaim,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');
const entries = (prefix: string, n: number): IngestEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    dedupeKey: key(prefix + i),
    url: 'https://feeds.example.org/' + prefix + '/' + i,
    title: 'Entry ' + i + ' of ' + prefix,
    summary: 'Synthetic summary ' + i,
    author: null,
    publishedAt: new Date(Date.UTC(2026, 11, 1 + (i % 28))).toISOString(),
  }));

async function freshActiveSources(conn: ReturnType<typeof openDatabase>, tag: string, n: number) {
  // The disposable test database may hold active sources from earlier tests; only ours count.
  await conn.pool.query('UPDATE news_sources SET active = false');
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = await createSource(conn, {
      name: 'Ingest 083 ' + tag + ' #' + i,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/' + tag + '/' + i + '.xml',
      fetchIntervalMinutes: 60,
      active: true,
      usageTerms: 'Synthetic source for the 083 scheduler test.',
    });
    ids.push(s.id);
  }
  return ids;
}

/** A worker loop: claim → "fetch" (same entries for every worker) → complete, until nothing is due. */
async function worker(
  conn: ReturnType<typeof openDatabase>,
  name: string,
  perSource: (c: SourceClaim) => IngestEntry[],
) {
  const handled: string[] = [];
  for (;;) {
    const claim = await claimDueSource(conn, 30_000);
    if (!claim) return handled;
    await new Promise((r) => setTimeout(r, 5 + Math.random() * 20));
    const record = await completeSourceFetch(conn, claim, {
      worker: name,
      startedAt: new Date(),
      durationMs: 12,
      outcome: 'ok',
      feedFormat: 'rss2',
      etag: '"v1"',
      entries: perSource(claim),
    });
    assert.equal(record.recorded, true);
    handled.push(claim.sourceId);
  }
}

test('083: two parallel workers create no duplicate imports and fetch each source once', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    const ids = await freshActiveSources(conn, tag, 6);
    const byId = (c: SourceClaim) => entries('shared-' + c.baseUrl, 25);
    const [a, b] = await Promise.all([
      worker(conn, 'worker-a', byId),
      worker(conn, 'worker-b', byId),
    ]);
    assert.equal(a.length + b.length, 6, 'every source fetched exactly once');
    assert.equal(new Set([...a, ...b]).size, 6, 'no source fetched by both workers');
    for (const id of ids) {
      assert.equal(await countSourceEntries(conn, id), 25, 'entries stored once per source');
      const runs = await listFetchRuns(conn, id);
      assert.equal(runs.length, 1);
      assert.equal(runs[0]!.entriesNew, 25);
    }
    // Nothing is due any more: both workers find no work.
    assert.equal(await claimDueSource(conn, 30_000), null);
  } finally {
    await conn.pool.end();
  }
});

test('083: the database duplicate lock holds even when two workers store the same entries at once', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    const [id] = await freshActiveSources(conn, tag, 1);
    const first = (await claimDueSource(conn, 5_000))!;
    assert.equal(first.sourceId, id);
    // The first worker stalls; its lease runs out and a second worker takes the source over.
    await conn.pool.query(
      `UPDATE news_sources SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
      [id],
    );
    const second = (await claimDueSource(conn, 30_000))!;
    assert.equal(second.sourceId, id);
    const same = entries('race-' + tag, 40);
    const report = (worker: string) => ({
      worker,
      startedAt: new Date(),
      durationMs: 5,
      outcome: 'ok' as const,
      entries: same,
    });
    const [late, current] = await Promise.all([
      completeSourceFetch(conn, first, report('stalled')),
      completeSourceFetch(conn, second, report('takeover')),
    ]);
    assert.equal(late.recorded, false, 'the stalled worker lost its lease and records nothing');
    assert.equal(current.recorded, true);
    assert.equal(await countSourceEntries(conn, id!), 40);

    // A later fetch with overlapping entries stores only the new ones.
    await conn.pool.query(
      `UPDATE news_sources SET next_fetch_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
      [id],
    );
    const third = (await claimDueSource(conn, 30_000))!;
    const record = await completeSourceFetch(conn, third, {
      worker: 'later',
      startedAt: new Date(),
      durationMs: 5,
      outcome: 'ok',
      entries: [...same.slice(10), ...entries('new-' + tag, 5), same[0]!],
    });
    assert.equal(record.entriesTotal, 36, 'in-batch duplicates are dropped');
    assert.equal(record.entriesNew, 5);
    assert.equal(await countSourceEntries(conn, id!), 45);
  } finally {
    await conn.pool.end();
  }
});

test('083: failures back off (Retry-After, doubling, 24 h cap); success resets; 304 keeps validators', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    const [id] = await freshActiveSources(conn, tag, 1);
    const due = () =>
      conn.pool.query(
        `UPDATE news_sources SET next_fetch_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
        [id],
      );
    const state = async () =>
      (
        await conn.pool.query(
          `SELECT failure_count, last_error_code, etag, extract(epoch from next_fetch_at - NOW()) / 60 AS minutes, last_success_at FROM news_sources WHERE id = $1`,
          [id],
        )
      ).rows[0];
    const fail = async (errorCode: string, retryAfterSeconds?: number, httpStatus?: number) => {
      const c = (await claimDueSource(conn, 30_000))!;
      return completeSourceFetch(conn, c, {
        worker: 'w',
        startedAt: new Date(),
        durationMs: 3,
        outcome: 'failed',
        errorCode,
        httpStatus,
        retryAfterSeconds,
      });
    };

    await fail('rate_limited', 3 * 3600, 429);
    let s = await state();
    assert.equal(s.failure_count, 1);
    assert.equal(s.last_error_code, 'rate_limited');
    assert.ok(Math.abs(s.minutes - 180) < 2, 'Retry-After of 3 h is respected: ' + s.minutes);
    await due();
    await fail('http_error', undefined, 503);
    s = await state();
    assert.equal(s.failure_count, 2);
    assert.ok(Math.abs(s.minutes - 240) < 2, '60 min × 2^2: ' + s.minutes);
    await due();
    await fail('timeout');
    await due();
    await fail('timeout');
    await due();
    await fail('timeout');
    s = await state();
    assert.ok(Math.abs(s.minutes - 960) < 2, 'factor capped at 16: ' + s.minutes);
    await conn.pool.query(`UPDATE news_sources SET fetch_interval_minutes = 600 WHERE id = $1`, [
      id,
    ]);
    await due();
    await fail('timeout');
    s = await state();
    assert.ok(Math.abs(s.minutes - 1440) < 2, 'never more than 24 h: ' + s.minutes);
    const runs = await listFetchRuns(conn, id!);
    assert.equal(runs.length, 6);
    assert.deepEqual(
      runs.map((r) => r.outcome),
      Array(6).fill('failed'),
    );

    await due();
    const ok = (await claimDueSource(conn, 30_000))!;
    await completeSourceFetch(conn, ok, {
      worker: 'w',
      startedAt: new Date(),
      durationMs: 3,
      outcome: 'ok',
      etag: '"abc"',
      lastModified: 'Sat, 12 Dec 2026 10:00:00 GMT',
      entries: entries('ok-' + tag, 2),
    });
    s = await state();
    assert.equal(s.failure_count, 0);
    assert.equal(s.last_error_code, null);
    assert.equal(s.etag, '"abc"');
    assert.ok(s.last_success_at);
    assert.ok(Math.abs(s.minutes - 600) < 2);
    const claim304 = (await due(), (await claimDueSource(conn, 30_000))!);
    assert.equal(
      claim304.etag,
      '"abc"',
      'the claim carries the validators for a conditional request',
    );
    await completeSourceFetch(conn, claim304, {
      worker: 'w',
      startedAt: new Date(),
      durationMs: 3,
      outcome: 'not_modified',
      httpStatus: 304,
    });
    s = await state();
    assert.equal(s.etag, '"abc"', '304 keeps the validators');
    // A new address starts fresh.
    await updateSource(conn, id!, { baseUrl: 'https://feeds.example.org/' + tag + '/moved.xml' });
    s = await state();
    assert.equal(s.etag, null);
    assert.equal(s.minutes, null);
  } finally {
    await conn.pool.end();
  }
});

test('083: inactive and deleted sources are never claimed; a deleted source loses its lease', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    const [a, b] = await freshActiveSources(conn, tag, 2);
    await setSourceActive(conn, a!, false);
    const claim = (await claimDueSource(conn, 30_000))!;
    assert.equal(claim.sourceId, b);
    await deleteSource(conn, b!);
    const record = await completeSourceFetch(conn, claim, {
      worker: 'w',
      startedAt: new Date(),
      durationMs: 1,
      outcome: 'ok',
      entries: entries('gone', 3),
    });
    assert.equal(record.recorded, false);
    assert.equal(await countSourceEntries(conn, b!), 0);
    assert.equal(await claimDueSource(conn, 30_000), null);
    await assert.rejects(claimDueSource(conn, 100), RangeError);
  } finally {
    await conn.pool.end();
  }
});
