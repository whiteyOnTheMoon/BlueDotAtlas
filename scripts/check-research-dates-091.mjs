// Roadmap 091: research date rules through the claims API, against the production build.
// A synthetic topic with three measurements, then:
// 1. A fresh observation published days later: new_observation, "observed …" script phrase,
//    the source's later revision flagged (updated_after_publication).
// 2. Old data published this week: archival_series, old_data_newly_published, never "new".
// 3. A measurement without observation date: undated, missing_observation_date.
// 4. The topic's "data as of" lines per publisher; period order and date validation (400).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-research-dates-091-qa');
mkdirSync(out, { recursive: true });
const port = 3191;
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
  throw new Error('091 runs only against the disposable bda_test database with synthetic credentials');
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

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const call = async (method, path, body, extra = {}) => {
    const res = await fetch(origin + path, {
      method,
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const topicKey = 'c-' + randomUUID();
  const DAY = 86_400_000;
  const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();

  // 1. Fresh observation.
  assert.equal((await fetch(origin + '/api/v1/claims?topicKey=' + topicKey)).status, 401);
  const fresh = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: rainfall reached 410 mm in 48 hours.', kind: 'measurement', value: 410, unit: 'mm', observedAt: daysAgo(4), observedUntil: daysAgo(2) });
  assert.equal(fresh.status, 201, fresh.text);
  assert.ok(fresh.body.observedUntil);
  const freshEv = await call('POST', '/api/v1/claims/' + fresh.body.id + '/evidence', { kind: 'primary', url: 'https://data.example.org/synthetic-rain', publisher: 'Example Met Service', locator: 'Station table, 48 h totals', publishedAt: daysAgo(1.5), updatedAt: daysAgo(0.2), dataAsOf: daysAgo(1.5) });
  assert.equal(freshEv.status, 201, freshEv.text);
  const ft = freshEv.body.timing;
  assert.equal(ft.timing, 'new_observation');
  assert.match(ft.scriptPhrase, /^observed /);
  assert.deepEqual(ft.warnings, ['updated_after_publication']);
  assert.ok(ft.firstPublishedAt && ft.lastUpdatedAt && ft.dataAsOf);
  checks.push(`fresh measurement: ${ft.timing}, "${ft.scriptPhrase}", lag ${ft.publicationLagDays} d, warning updated_after_publication`);

  // 2. Old data, newly published.
  const old = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: glacier mass loss was 1.2 m w.e.', kind: 'measurement', value: 1.2, unit: 'm w.e.', observedAt: daysAgo(800), observedUntil: daysAgo(500) });
  const oldEv = await call('POST', '/api/v1/claims/' + old.body.id + '/evidence', { kind: 'primary', url: 'https://data.example.org/synthetic-glacier', publisher: 'Example Glacier Survey', locator: 'Annual balance table', publishedAt: daysAgo(3), dataAsOf: daysAgo(500) });
  const ot = oldEv.body.timing;
  assert.equal(ot.timing, 'archival_series');
  assert.ok(ot.warnings.includes('old_data_newly_published'));
  assert.match(ot.scriptPhrase, /not a new observation/);
  checks.push(`old data published this week: ${ot.timing}, warning old_data_newly_published, "${ot.scriptPhrase}"`);

  // 3. Undated measurement.
  const undated = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: wind gusts of 180 km/h.', kind: 'measurement', value: 180, unit: 'km/h' });
  assert.equal(undated.body.timing.timing, 'undated');
  assert.ok(undated.body.timing.warnings.includes('missing_observation_date'));
  checks.push('measurement without observation date: undated, missing_observation_date, "' + undated.body.timing.scriptPhrase + '"');

  // 4. Data stand and validation.
  const list = await call('GET', '/api/v1/claims?topicKey=' + topicKey);
  assert.equal(list.status, 200);
  assert.equal(list.body.dataStand.lines.length, 2);
  assert.match(list.body.dataStand.lines[0], /^Example Glacier Survey — data as of \d{1,2} \w+ \d{4}$/);
  assert.match(list.body.dataStand.lines[1], /^Example Met Service — data as of /);
  const reversed = await call('PATCH', '/api/v1/claims/' + fresh.body.id, { observedUntil: daysAgo(30) });
  assert.equal(reversed.status, 400);
  assert.equal(reversed.body.error.details.field, 'observedUntil');
  const untilOnly = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: end without start.', kind: 'event', observedUntil: daysAgo(1) });
  assert.equal(untilOnly.status, 400);
  const secret = 'SYNTHETIC-not-echoed-' + Date.now();
  const badEv = await call('POST', '/api/v1/claims/' + fresh.body.id + '/evidence', { kind: 'primary', url: 'https://data.example.org/x', publisher: 'P', locator: 'L', updatedAt: secret, dataAsOf: 'yesterday' });
  assert.equal(badEv.status, 400);
  assert.ok(!badEv.text.includes(secret), 'submitted values are not echoed');
  assert.deepEqual(badEv.body.error.details.field.split(',').sort(), ['dataAsOf', 'updatedAt']);
  checks.push('topic data stand: ' + list.body.dataStand.lines.join(' | ') + '; reversed period and end-without-start 400, invalid dates 400 without echo');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, dataStand: list.body.dataStand, timings: [ft, ot] }, null, 2) + '\n');
  console.log('091 research dates PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
