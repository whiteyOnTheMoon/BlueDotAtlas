// Roadmap 088: topic taxonomy and place reference, end to end against the production build.
// Synthetic articles (storm in Florida, quake in Japan with coordinates, bloom in the Gulf of
// Mexico, climate report), clustered by the service the worker runs, then:
// 1. Every topic carries categories with reasons and a map reference (place or coordinates).
// 2. ?category= and ?place= filter correctly (a place includes everything inside it).
// 3. Unknown categories and places are rejected with 400.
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
const out = resolve(repo, '.tmp-taxonomy-088-qa');
mkdirSync(out, { recursive: true });
const port = 3188;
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
  throw new Error('088 runs only against the disposable bda_test database with synthetic credentials');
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
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 088 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 088 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-088/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 088 taxonomy check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-088', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/qa-088/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h),
      })),
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    return source;
  }
  // Synthetic texts written for this check.
  await ingest('mixed', [
    ['storm', 'Hurricane Tilda brings storm surge to Florida', 'Thousands evacuated as heavy rain and storm surge hit Tampa.', 10],
    ['quake', 'M 6.2 earthquake near Hokkaido, Japan', 'The fault slipped at a depth of 30 km; epicentre at 42.6°N 143.1°E.', 12],
    ['bloom', 'Phytoplankton bloom swirls in the Gulf of Mexico', 'The Landsat 9 satellite captured marine plankton along the coast.', 14],
    ['warming', 'Record warm year driven by greenhouse gas emissions', 'Global warming pushed temperatures to new highs, the IPCC says.', 16],
  ]);
  await rebuildTopicClusters(conn);

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const get = (path) => fetch(origin + path, { headers: { Cookie: cookies } });
  const mine = async (query) => {
    const res = await get('/api/v1/topic-clusters?limit=200' + query);
    assert.equal(res.status, 200, query);
    const body = await res.json();
    return body.clusters.filter((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  };
  const slugs = (clusters) => clusters.map((c) => c.members[0].originalUrl.split('/').pop()).sort();

  // 1. Categories and map reference.
  const all = await mine('');
  assert.deepEqual(slugs(all), ['bloom', 'quake', 'storm', 'warming']);
  const by = Object.fromEntries(all.map((c) => [c.members[0].originalUrl.split('/').pop(), c.taxonomy]));
  assert.deepEqual([by.storm.primaryCategory, by.quake.primaryCategory, by.bloom.primaryCategory, by.warming.primaryCategory], ['extreme_weather', 'geology', 'oceans', 'climate_change']);
  assert.deepEqual(by.storm.point, { lat: 28, lon: -82, source: 'place' });
  assert.deepEqual(by.quake.point, { lat: 42.6, lon: 143.1, source: 'text' });
  assert.equal(by.warming.point, null);
  assert.ok(by.storm.categories[0].reasons.includes('event type: tropical cyclone'));
  checks.push('primary categories storm/quake/bloom/climate = extreme_weather/geology/oceans/climate_change; points Florida (place), 42.6N 143.1E (text), none for the climate report');

  // 2. Filters.
  const expect = {
    '&category=extreme_weather': ['storm'],
    '&category=geology': ['quake'],
    '&category=oceans': ['bloom'],
    '&category=satellites': ['bloom'],
    '&category=climate_change': ['warming'],
    '&category=natural_disasters': ['quake', 'storm'],
    '&place=florida': ['storm'],
    '&place=united_states': ['storm'],
    '&place=atlantic': ['bloom'],
    '&place=asia': ['quake'],
    '&place=europe': [],
    '&category=geology&place=japan': ['quake'],
    '&category=geology&place=florida': [],
  };
  for (const [query, want] of Object.entries(expect)) assert.deepEqual(slugs(await mine(query)), want, query);
  checks.push(Object.keys(expect).length + ' category/place filter combinations correct (place includes everything inside it)');

  // 3. Validation.
  for (const q of ['?category=sports', '?category=', '?place=atlantis', '?place=__proto__', '?category=oceans&category=geology']) {
    assert.equal((await get('/api/v1/topic-clusters' + q)).status, 400, q);
  }
  checks.push('unknown category/place, empty and repeated parameters → 400');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, taxonomy: by }, null, 2) + '\n');
  console.log('088 topic taxonomy PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
