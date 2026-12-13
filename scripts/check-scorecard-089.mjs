// Roadmap 089: topic scorecard, end to end against the production build.
// A well-sourced storm (NOAA, NASA and a local report) and a thin single-origin item
// (synthetic texts, written through the ingestion service into the disposable bda_test
// database), clustered by the service the worker runs, then:
// 1. Every topic carries six partial scores with reasons, warnings and the disclaimer that
//    the score is not a measure of truth.
// 2. sort=score puts the better topic first; the overall value is reproducible from the parts.
// 3. Invalid sort values are rejected with 400.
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
const out = resolve(repo, '.tmp-scorecard-089-qa');
mkdirSync(out, { recursive: true });
const port = 3189;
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
  throw new Error('089 runs only against the disposable bda_test database with synthetic credentials');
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
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 089 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 089 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-089/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 089 scorecard check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-089', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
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
  await ingest('noaa', [['https://www.noaa.gov/news/rhea-', 'Hurricane Rhea nears the Bahamas', 'NOAA hurricane hunters measured a central pressure of 930 hPa.', 40]]);
  await ingest('nasa', [['https://science.nasa.gov/earth/rhea-', 'Satellites track Hurricane Rhea over the Bahamas', 'NASA satellite data show warm water fuelling the storm.', 30]]);
  await ingest('local', [['https://nassau.example.org/rhea-', 'Hurricane Rhea: Bahamas prepare shelters', 'Residents in Nassau boarded up windows.', 20]]);
  await ingest('thin', [['https://blog.example.org/lights-', 'Strange lights reported over the hills', 'A blogger posted photos of unusual lights.', 10]]);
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

  // 1. Partial scores, reasons, warnings, disclaimer.
  const res = await get('/api/v1/topic-clusters?limit=200&sort=score');
  assert.equal(res.status, 200);
  const ours = (await res.json()).clusters.filter((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.equal(ours.length, 2);
  const [storm, thin] = ours;
  for (const { scorecard } of ours) {
    assert.deepEqual(scorecard.criteria.map((c) => c.id), ['novelty', 'explanatory', 'data', 'visual', 'sources', 'sensitivity']);
    assert.ok(scorecard.criteria.every((c) => c.reasons.length > 0 && c.value >= 0 && c.value <= 100));
    assert.match(scorecard.disclaimer, /not a measure of truth/);
    const sens = scorecard.criteria.find((c) => c.id === 'sensitivity').value;
    const recomputed = Math.round(Math.max(0, Math.min(100, scorecard.criteria.reduce((s, c) => s + c.value * c.weight, 0) - sens * 0.15)));
    assert.equal(scorecard.overall, recomputed, 'overall is reproducible from the parts');
  }
  checks.push('6 partial scores with reasons on every topic; overall reproducible from the parts; disclaimer "not a measure of truth"');

  // 2. Order and warnings.
  assert.equal(storm.namedEvent, 'storm:rhea');
  assert.ok(storm.scorecard.overall > thin.scorecard.overall);
  assert.equal(thin.scorecard.recommendation, 'weak');
  const codes = thin.scorecard.warnings.map((w) => w.code);
  assert.ok(codes.includes('single_origin') && codes.includes('no_primary') && codes.includes('no_dataset'), codes.join(','));
  checks.push(`sort=score: Hurricane Rhea ${storm.scorecard.overall} (${storm.scorecard.recommendation}, ${storm.independentOrigins} origins) before the thin item ${thin.scorecard.overall} (${thin.scorecard.recommendation}; warnings ${codes.join(', ')})`);

  // 3. Validation.
  for (const q of ['?sort=best', '?sort=', '?sort=score&sort=recent']) {
    assert.equal((await get('/api/v1/topic-clusters' + q)).status, 400, q);
  }
  assert.equal((await get('/api/v1/topic-clusters?sort=recent')).status, 200);
  checks.push('invalid sort values → 400; sort=recent → 200');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, scorecards: ours.map((c) => ({ label: c.label, scorecard: c.scorecard })) }, null, 2) + '\n');
  console.log('089 topic scorecard PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
