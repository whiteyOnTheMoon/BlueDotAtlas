// Roadmap 086: topic clustering, end to end against the production build.
// Synthetic articles from three sources (written through the ingestion service into the
// disposable bda_test database), clustered by the service the worker runs, then:
// 1. GET /api/v1/topic-clusters is admin-only; two articles about the same storm (from two
//    sources) form one cluster with reasons; a second storm and a different quake stay apart.
// 2. Near misses are explained (kept apart because of …).
// 3. Query validation, detail 200/400/404, 405.
// 4. Members of a deleted source disappear.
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
  rebuildTopicClusters,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-topic-clusters-086-qa');
mkdirSync(out, { recursive: true });
const port = 3186;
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
  throw new Error('086 runs only against the disposable bda_test database with synthetic credentials');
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
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  await conn.pool.query('UPDATE news_sources SET active = false');
  // Earlier runs against the same test database would join the same clusters: retire them.
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 086 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 086 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-086/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 086 clustering check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-086', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/qa-086/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h),
      })),
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    return source;
  }
  // Synthetic texts written for this check.
  await ingest('weather', [
    ['ysolde-1', 'Hurricane Ysolde nears the Bahamas', 'NOAA expects Hurricane Ysolde to reach the Bahamas with dangerous storm surge.', 40],
    ['xaver', 'Typhoon Xaver brushes Okinawa', 'Typhoon Xaver brought heavy rain to Okinawa, Japan.', 38],
  ]);
  const space = await ingest('space', [
    ['ysolde-2', 'Satellite view: Ysolde over the Bahamas', 'NASA imagery shows the eye of Hurricane Ysolde passing over the Bahamas.', 30],
  ]);
  await ingest('quakes', [
    ['quake-peru', 'M 6.9 earthquake near the coast of Peru', 'A magnitude 6.9 earthquake struck near Peru.', 20],
    ['quake-japan', 'M 5.2 earthquake near Hokkaido, Japan', 'A magnitude 5.2 earthquake shook Hokkaido.', 21],
  ]);
  const built = await rebuildTopicClusters(conn);
  assert.ok(built.multiItemClusters >= 1);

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

  // 1. Grouping.
  assert.equal((await fetch(origin + '/api/v1/topic-clusters')).status, 401);
  assert.equal((await fetch(origin + '/api/v1/topic-clusters/' + crypto.randomUUID())).status, 401);
  const res = await get('/api/v1/topic-clusters?limit=200');
  assert.equal(res.status, 200);
  const body = await res.json();
  const ours = body.clusters.filter((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  const groups = ours.map((c) => c.members.map((m) => m.originalUrl.split('/').pop()).sort().join('+')).sort();
  assert.deepEqual(groups, ['quake-japan', 'quake-peru', 'xaver', 'ysolde-1+ysolde-2']);
  const ysolde = ours.find((c) => c.namedEvent === 'storm:ysolde');
  assert.equal(ysolde.label, 'Tropical cyclone Ysolde');
  assert.equal(ysolde.sourceCount, 2);
  const second = ysolde.members.find((m) => m.linkedTo);
  assert.ok(second.reasons.includes('same named storm: Ysolde') && second.reasons.some((r) => r.startsWith('shared place: Bahamas')), second.reasons.join(' | '));
  checks.push('anonymous 401; storm Ysolde from 2 sources = 1 cluster with reasons (' + second.reasons.slice(0, 3).join('; ') + '); Typhoon Xaver and two different quakes stay separate');

  // 2. Near misses.
  const xaver = ours.find((c) => c.namedEvent === 'storm:xaver');
  assert.ok(xaver.keptApartFrom.some((k) => k.key === ysolde.key && /different named storms|different places/.test(k.reason)), JSON.stringify(xaver.keptApartFrom));
  checks.push('near miss explained: Xaver kept apart from Ysolde (' + xaver.keptApartFrom.find((k) => k.key === ysolde.key).reason + ')');

  // 3. Validation and detail.
  const multi = await (await get('/api/v1/topic-clusters?minItems=2&limit=200')).json();
  assert.ok(multi.clusters.every((c) => c.itemCount >= 2) && multi.clusters.some((c) => c.key === ysolde.key));
  for (const q of ['?minItems=0', '?minItems=101', '?limit=0', '?limit=201', '?offset=x', '?foo=1', '?limit=5&limit=6']) {
    assert.equal((await get('/api/v1/topic-clusters' + q)).status, 400, q);
  }
  const detail = await get('/api/v1/topic-clusters/' + ysolde.id);
  assert.equal(detail.status, 200);
  assert.deepEqual(await detail.json(), ysolde);
  assert.equal((await get('/api/v1/topic-clusters/not-a-uuid')).status, 400);
  assert.equal((await get('/api/v1/topic-clusters/' + ysolde.id + '?x=1')).status, 400);
  assert.equal((await get('/api/v1/topic-clusters/' + crypto.randomUUID())).status, 404);
  assert.equal((await get('/api/v1/topic-clusters', { method: 'POST', headers: { origin } })).status, 405);
  checks.push('minItems filter; 7 bad queries 400; detail 200/400/404; POST 405');

  // 4. Deleted source.
  await deleteSource(conn, space.id);
  const after = await (await get('/api/v1/topic-clusters/' + ysolde.id)).json();
  assert.equal(after.itemCount, 1);
  checks.push('members of a deleted source disappear (Ysolde now 1 item)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', rebuild: built, checks }, null, 2) + '\n');
  console.log('086 topic clusters PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
