// Roadmap 085: NewsItem API with provenance, end to end against the production build.
// Synthetic source and entries (written through the ingestion service into the disposable
// bda_test database), then:
// 1. GET /api/v1/news-items is admin-only and returns items with provenance (source, feed,
//    original link, publisher id, first/last fetch run, worker) and metadata only.
// 2. A second fetch run keeps first-seen and moves last-seen.
// 3. Query validation (sourceId, limit, offset, unknown fields), detail 200/400/404, 405.
// 4. Items of a deleted source disappear from list and detail.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  deleteSource,
  openDatabase,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-news-items-085-qa');
mkdirSync(out, { recursive: true });
const port = 3185;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('085 runs only against the disposable bda_test database with synthetic credentials');
}

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...process.env, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });
server.stderr.on('data', (d) => { log = (log + String(d)).slice(-4000); });

const conn = openDatabase();
const checks = [];
const key = (s) => createHash('sha256').update(s).digest('hex');

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  await conn.pool.query('UPDATE news_sources SET active = false');
  const source = await createSource(conn, {
    name: 'QA 085 ' + tag,
    kind: 'rss',
    baseUrl: 'https://feeds.example.org/qa-085/' + tag + '.xml',
    fetchIntervalMinutes: 15,
    active: true,
    usageTerms: 'Synthetic QA source for the 085 news item API.',
  });
  const entries = [0, 1, 2].map((i) => ({
    dedupeKey: key(tag + i),
    url: 'https://feeds.example.org/qa-085/' + tag + '/article-' + i,
    title: 'Synthetic article ' + i,
    summary: 'Synthetic summary ' + i,
    author: null,
    publishedAt: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(),
    guid: 'urn:qa085:' + tag + ':' + i,
    updatedAt: null,
    language: 'en',
    credit: 'Synthetic Publisher',
  }));
  async function run(worker) {
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, { worker, startedAt: new Date(), durationMs: 9, outcome: 'ok', feedFormat: 'rss2', entries });
    await conn.pool.query('UPDATE news_sources SET next_fetch_at = NOW() WHERE id = $1', [source.id]);
  }
  await run('qa-085-first');

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const get = (path, init = {}) => fetch(origin + path, { ...init, headers: { Cookie: cookies, ...(init.headers ?? {}) } });

  // 1. Admin-only list with provenance.
  assert.equal((await fetch(origin + '/api/v1/news-items')).status, 401);
  assert.equal((await fetch(origin + '/api/v1/news-items/' + crypto.randomUUID())).status, 401);
  const listed = await get('/api/v1/news-items?sourceId=' + source.id);
  assert.equal(listed.status, 200);
  const list = await listed.json();
  assert.equal(list.items.length, 3);
  assert.deepEqual(list.items.map((n) => n.title), ['Synthetic article 2', 'Synthetic article 1', 'Synthetic article 0']);
  const item = list.items[0];
  assert.equal(item.originalUrl, 'https://feeds.example.org/qa-085/' + tag + '/article-2');
  assert.equal(item.contentAccess, 'metadata_only');
  assert.equal(item.language, 'en');
  assert.equal(item.credit, 'Synthetic Publisher');
  assert.equal(item.provenance.sourceId, source.id);
  assert.equal(item.provenance.feedUrl, source.baseUrl);
  assert.equal(item.provenance.publisherId, 'urn:qa085:' + tag + ':2');
  assert.equal(item.provenance.firstFetchedBy, 'qa-085-first');
  assert.ok(item.provenance.firstRunId && item.provenance.firstRunId === item.provenance.lastRunId);
  assert.ok(!JSON.stringify(list).includes('BDA_SOURCE_'), 'no key references');
  checks.push('list: anonymous 401, admin 200 with 3 items newest first, original link, metadata_only, language, credit and full provenance');

  // 2. Second run.
  await run('qa-085-second');
  const detail = await get('/api/v1/news-items/' + item.id);
  assert.equal(detail.status, 200);
  const again = await detail.json();
  assert.equal(again.provenance.firstRunId, item.provenance.firstRunId);
  assert.equal(again.provenance.firstFetchedBy, 'qa-085-first');
  assert.notEqual(again.provenance.lastRunId, item.provenance.lastRunId);
  assert.equal((await (await get('/api/v1/news-items?sourceId=' + source.id)).json()).items.length, 3);
  checks.push('second fetch run: no duplicates, first run kept, last run moved');

  // 3. Validation.
  for (const q of ['?sourceId=nope', '?limit=0', '?limit=201', '?offset=-1', '?offset=x', '?foo=1', '?limit=5&limit=6']) {
    const r = await get('/api/v1/news-items' + q);
    assert.equal(r.status, 400, q);
  }
  const paged = await (await get('/api/v1/news-items?sourceId=' + source.id + '&limit=1&offset=1')).json();
  assert.deepEqual([paged.items.length, paged.items[0].title, paged.limit, paged.offset], [1, 'Synthetic article 1', 1, 1]);
  assert.equal((await get('/api/v1/news-items/not-a-uuid')).status, 400);
  assert.equal((await get('/api/v1/news-items/' + item.id + '?x=1')).status, 400);
  assert.equal((await get('/api/v1/news-items/' + crypto.randomUUID())).status, 404);
  assert.equal((await get('/api/v1/news-items', { method: 'POST', headers: { origin } })).status, 405);
  assert.equal((await get('/api/v1/news-items/' + item.id, { method: 'DELETE', headers: { origin } })).status, 405);
  checks.push('validation: 7 bad queries 400, paging limit/offset, detail 400/404, POST and DELETE 405');

  // 4. Deleted source.
  await deleteSource(conn, source.id);
  assert.equal((await get('/api/v1/news-items/' + item.id)).status, 404);
  assert.equal((await (await get('/api/v1/news-items?sourceId=' + source.id)).json()).items.length, 0);
  checks.push('items of a deleted source are hidden (list and detail)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('085 news items PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
