// Roadmap 084: /admin/sources health monitoring, end to end in real Chrome.
// Synthetic sources with recorded fetch runs (written straight into the disposable bda_test
// database): healthy, failing (rate limited twice), feed format changed, inactive, never fetched.
// 1. The dashboard shows a visible alert that links to /admin/sources.
// 2. /admin/sources shows state, last success, duration, error code, next check and the runs;
//    the failing source explains its error and that it backs off.
// 3. The rest of the system keeps working: dashboard projects and studio step 2 load.
// 4. The health API is admin-only and returns no addresses or key references.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, createSource, openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-source-health-084-qa');
mkdirSync(out, { recursive: true });
const port = 3184;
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
  throw new Error('084 runs only against the disposable bda_test database with synthetic credentials');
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
const shots = [];
async function shot(page, name) {
  await page.screenshot({ path: resolve(out, name + '.png'), fullPage: true });
  shots.push(name);
}

async function source(tag, label, fields, runs) {
  const s = await createSource(conn, {
    name: 'QA 084 ' + label + ' ' + tag,
    kind: 'rss',
    baseUrl: 'https://feeds.example.org/qa-084/' + tag + '/' + label.toLowerCase().replace(/\W+/g, '-') + '.xml',
    fetchIntervalMinutes: 60,
    active: fields.active ?? true,
    usageTerms: 'Synthetic QA source for the 084 health page.',
  });
  await conn.pool.query(
    `UPDATE news_sources SET last_success_at = $2, last_attempt_at = $3, next_fetch_at = $4,
       failure_count = $5, last_error_code = $6 WHERE id = $1`,
    [s.id, fields.lastSuccessAt ?? null, fields.lastAttemptAt ?? null, fields.nextFetchAt ?? null, fields.failureCount ?? 0, fields.lastErrorCode ?? null],
  );
  for (const r of runs) {
    await conn.pool.query(
      `INSERT INTO source_fetch_runs (source_id, worker, started_at, duration_ms, outcome, error_code, http_status, feed_format, entries_total, entries_new)
       VALUES ($1, 'qa-084', $2, $3, $4, $5, $6, $7, $8, $9)`,
      [s.id, r.at, r.ms, r.outcome, r.error ?? null, r.status ?? null, r.format ?? null, r.total ?? 0, r.fresh ?? 0],
    );
  }
  return s;
}

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  const now = Date.now();
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  const ahead = (min) => new Date(now + min * 60_000).toISOString();
  const { project } = await createProject(conn, { title: 'Health 084 ' + tag });
  await source(tag, 'Healthy', { lastSuccessAt: ago(20), lastAttemptAt: ago(20), nextFetchAt: ahead(40) }, [
    { at: ago(80), ms: 640, outcome: 'ok', status: 200, format: 'rss2', total: 12, fresh: 12 },
    { at: ago(20), ms: 410, outcome: 'not_modified', status: 304 },
  ]);
  await source(tag, 'Failing', { lastSuccessAt: ago(400), lastAttemptAt: ago(30), nextFetchAt: ahead(210), failureCount: 2, lastErrorCode: 'rate_limited' }, [
    { at: ago(400), ms: 500, outcome: 'ok', status: 200, format: 'atom', total: 5, fresh: 5 },
    { at: ago(150), ms: 230, outcome: 'failed', error: 'rate_limited', status: 429 },
    { at: ago(30), ms: 210, outcome: 'failed', error: 'rate_limited', status: 429 },
  ]);
  await source(tag, 'Format', { lastSuccessAt: ago(10), lastAttemptAt: ago(10), nextFetchAt: ahead(50) }, [
    { at: ago(70), ms: 300, outcome: 'ok', status: 200, format: 'rss2', total: 9, fresh: 9 },
    { at: ago(10), ms: 320, outcome: 'ok', status: 200, format: 'atom', total: 9, fresh: 1 },
  ]);
  await source(tag, 'Switched off', { active: false }, []);
  await source(tag, 'Brand new', {}, []);

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => { pageErrors.push('unexpected dialog: ' + d.message()); void d.dismiss(); });

  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');

  // 1. Dashboard alert.
  const alert = page.locator('[data-source-alert="attention"]');
  await alert.waitFor();
  const alertText = (await alert.innerText()).replace(/\s+/g, ' ');
  assert.match(alertText, /need attention: \d+ failing, \d+ overdue/);
  await page.locator('[data-project-id="' + project.id + '"]').waitFor();
  await shot(page, '01-dashboard-alert');
  await alert.getByRole('link', { name: 'Open source health' }).click();
  await page.waitForURL('**/admin/sources');
  checks.push('dashboard alert "' + alertText + '" links to /admin/sources; projects still listed');

  // 2. Health page.
  await page.getByRole('heading', { name: 'Source health', level: 1 }).waitFor();
  await page.locator('.source-alert[role="alert"]').waitFor();
  const card = (label) => page.locator('li.health-card', { hasText: 'QA 084 ' + label + ' ' + tag });
  const states = { Healthy: 'ok', Failing: 'failing', Format: 'ok', 'Switched off': 'inactive', 'Brand new': 'never' };
  for (const [label, state] of Object.entries(states)) {
    assert.equal(await card(label).getAttribute('data-health'), state, label);
  }
  const failing = card('Failing');
  await failing.getByText('2 failed attempts in a row:', { exact: false }).waitFor();
  await failing.getByText('rate limit', { exact: false }).waitFor();
  await failing.getByText('other sources continue', { exact: false }).waitFor();
  assert.equal(await failing.locator('[data-error-code="rate_limited"]').count(), 1);
  assert.equal(await failing.locator('tr[data-outcome="failed"]').count(), 2);
  await failing.getByText('HTTP 429', { exact: false }).first().waitFor();
  await card('Format').locator('[data-format-change="true"]').getByText('from rss2 to atom', { exact: false }).waitFor();
  await card('Healthy').getByText('410 ms', { exact: false }).first().waitFor();
  await card('Brand new').getByText('Due now', { exact: true }).waitFor();
  await card('Switched off').getByText('Not scheduled (inactive)', { exact: true }).waitFor();
  await shot(page, '02-source-health');
  checks.push('health page: states ok/failing/format change/inactive/never; failing shows error code, explanation, back-off note, HTTP 429 runs; durations and next check shown');

  // 3. The rest of the system keeps working.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/news-sources');
  await page.locator('#source-register').getByRole('heading', { name: 'Source register' }).waitFor();
  await page.locator('li.source-card', { hasText: 'QA 084 Failing ' + tag }).waitFor();
  checks.push('studio step 2 still loads and lists the failing source');

  // 4. Health API.
  const anon = await fetch(origin + '/api/v1/sources/health');
  assert.equal(anon.status, 401);
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const res = await fetch(origin + '/api/v1/sources/health', { headers: { Cookie: cookies } });
  assert.equal(res.status, 200);
  const text = await res.text();
  const body = JSON.parse(text);
  assert.ok(body.attention >= 2, 'failing and format-changed sources need attention');
  assert.ok(!text.includes('feeds.example.org') && !text.includes('BDA_SOURCE_'), 'no addresses or key references');
  const post = await fetch(origin + '/api/v1/sources/health', { method: 'POST', headers: { Cookie: cookies, origin } });
  assert.equal(post.status, 405);
  checks.push('health API: anonymous 401, admin 200 (attention ' + body.attention + '), POST 405, no addresses or key references');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, screenshots: shots }, null, 2) + '\n');
  console.log('084 source health PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
