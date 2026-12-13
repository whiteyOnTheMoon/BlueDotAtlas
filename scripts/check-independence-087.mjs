// Roadmap 087: source independence report, end to end against the production build.
// A NASA release, two reposts of it on other sites and one independent local report about the
// same storm (synthetic texts, written through the ingestion service into the disposable
// bda_test database), clustered by the service the worker runs, then:
// 1. The cluster has 4 reports from 4 sources but only 2 independent origins.
// 2. The NASA origin names the release as canonical and the reposts as citations with evidence.
// 3. Detail and list agree; the report never repeats summaries in the member list.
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
const out = resolve(repo, '.tmp-independence-087-qa');
mkdirSync(out, { recursive: true });
const port = 3187;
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
  throw new Error('087 runs only against the disposable bda_test database with synthetic credentials');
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
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 087 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 087 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-087/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 087 independence check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-087', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([link, title, summary, h, credit]) => ({
        dedupeKey: key(tag + link),
        url: link + tag,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h), credit: credit ?? null,
      })),
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    return source;
  }
  // Synthetic texts written for this check.
  const release = 'NASA satellites measured record rainfall as Hurricane Viggo stalled over Puerto Rico, dropping more than 500 millimetres in two days across the central mountains.';
  await ingest('nasa', [['https://science.nasa.gov/earth/viggo-rain-', 'Viggo soaks Puerto Rico', release, 30, 'NASA Earth Observatory']]);
  await ingest('blog', [['https://blog.example.org/viggo-', 'Record rain from Hurricane Viggo in Puerto Rico', 'According to NASA, ' + release, 26]]);
  await ingest('news', [['https://news.example.org/viggo-', 'Hurricane Viggo: 500 mm of rain in Puerto Rico', 'NASA said its satellites measured record rainfall as Hurricane Viggo stalled over Puerto Rico.', 24]]);
  await ingest('local', [['https://sanjuan.example.org/viggo-', 'Hurricane Viggo floods streets across Puerto Rico', 'Our reporters saw flooded streets in San Juan after Hurricane Viggo.', 20]]);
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
  const get = (path) => fetch(origin + path, { headers: { Cookie: cookies } });

  // 1. Count.
  const list = await (await get('/api/v1/topic-clusters?minItems=2&limit=200')).json();
  const viggo = list.clusters.find((c) => c.namedEvent === 'storm:viggo' && c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(viggo, 'the four reports form one event');
  assert.deepEqual([viggo.itemCount, viggo.sourceCount, viggo.independentOrigins, viggo.independence.dependentReports], [4, 4, 2, 2]);
  checks.push('Hurricane Viggo: 4 reports from 4 sources, 2 independent origins (2 reports are dependent)');

  // 2. Evidence.
  const nasa = viggo.independence.origins.find((o) => o.originator === 'nasa');
  const canonical = viggo.members.find((m) => m.newsItemId === nasa.canonicalId);
  assert.ok(canonical.originalUrl.startsWith('https://science.nasa.gov/'));
  const reposts = nasa.members.filter((m) => m.relation === 'citation');
  assert.equal(reposts.length, 2);
  for (const r of reposts) {
    assert.equal(r.tiedTo, nasa.canonicalId);
    assert.ok(r.evidence[0].startsWith('attributes its content to NASA'), r.evidence.join(' | '));
  }
  const local = viggo.independence.origins.find((o) => o.originator === null);
  assert.equal(local.members.length, 1);
  checks.push('NASA release is canonical; both reposts tied to it as citations ("' + reposts[0].evidence.join('; ') + '"); local report stands alone');

  // 3. Detail.
  const detail = await (await get('/api/v1/topic-clusters/' + viggo.id)).json();
  assert.deepEqual(detail, viggo);
  assert.ok(!('summary' in detail.members[0]));
  checks.push('detail equals list entry; member list carries no summaries');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, independence: viggo.independence }, null, 2) + '\n');
  console.log('087 source independence PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
