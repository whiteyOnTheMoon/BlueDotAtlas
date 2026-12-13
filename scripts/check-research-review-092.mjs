// Roadmap 092: research review through the claims API, against the production build.
// A synthetic topic, then:
// 1. A spectacular statement backed only by news reports is "blockiert"; "supported" is
//    refused (409 spectacular_without_primary). With a primary source and a second
//    independent publisher it becomes "bestätigt".
// 2. Differing figures and a contradicting agency are listed; marked disputed → "eingeschränkt".
// 3. An unverified claim is "unklar"; the topic summary counts all four labels.
// 4. reportedValue validation without echo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-research-review-092-qa');
mkdirSync(out, { recursive: true });
const port = 3192;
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
  throw new Error('092 runs only against the disposable bda_test database with synthetic credentials');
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
  const ev = (claimId, over) => call('POST', '/api/v1/claims/' + claimId + '/evidence', { kind: 'secondary', url: 'https://news.example.org/' + randomUUID(), publisher: 'Daily News', locator: 'paragraph 2', ...over });

  // 1. Spectacular statement.
  assert.equal((await fetch(origin + '/api/v1/claims?topicKey=' + topicKey)).status, 401);
  const wild = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: the glacier saw an unprecedented, record collapse.', kind: 'event' });
  assert.equal(wild.status, 201, wild.text);
  await ev(wild.body.id, {});
  const reported = await ev(wild.body.id, { publisher: 'Other Paper' });
  assert.equal(reported.body.review.verdict, 'blocked');
  assert.equal(reported.body.review.label, 'blockiert');
  assert.equal(reported.body.review.reasons[0].code, 'spectacular_without_primary');
  const refused = await call('PATCH', '/api/v1/claims/' + wild.body.id, { status: 'supported' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.details.field, 'spectacular_without_primary');
  await ev(wild.body.id, { kind: 'primary', publisher: 'Glacier Survey', locator: 'Mass balance table 3' });
  const confirmed = await call('PATCH', '/api/v1/claims/' + wild.body.id, { status: 'supported', confidence: 'high' });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(confirmed.body.review.label, 'bestätigt');
  checks.push(`spectacular statement (${reported.body.review.spectacular.join(', ')}) on two news reports: blockiert, "supported" refused 409 spectacular_without_primary; with primary source + independent publishers: bestätigt`);

  // 2. Differing figures and a contradiction.
  const sst = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: sea surface temperature reached 30.2 °C.', kind: 'measurement', value: 30.2, unit: '°C', observedAt: '2026-08-01T00:00:00Z' });
  await ev(sst.body.id, { kind: 'primary', publisher: 'Ocean Agency', reportedValue: 30.2 });
  await ev(sst.body.id, { publisher: 'Model Group', reportedValue: 28.1, stance: 'qualifies' });
  const contra = await ev(sst.body.id, { kind: 'primary', publisher: 'Second Agency', reportedValue: 29.0, stance: 'contradicts' });
  assert.equal(contra.body.review.verdict, 'blocked');
  assert.equal(contra.body.review.reasons.at(-1).code, 'unresolved_contradiction');
  const disputed = await call('PATCH', '/api/v1/claims/' + sst.body.id, { status: 'disputed', uncertaintyNote: 'Agencies use different baselines.' });
  assert.equal(disputed.status, 200, disputed.text);
  const r = disputed.body.review;
  assert.equal(r.label, 'eingeschränkt');
  assert.deepEqual(r.reasons.map((x) => x.code), ['disputed', 'contradicting_source', 'qualifying_source', 'figures_differ']);
  assert.deepEqual(r.differences, ['Model Group (secondary) reports 28.1 °C, the claim uses 30.2 °C', 'Second Agency (primary) reports 29 °C, the claim uses 30.2 °C']);
  checks.push('differing figures listed (' + r.differences.join('; ') + '); unresolved contradiction blocks, marked disputed → eingeschränkt');

  // 3. Unclear and summary.
  const plain = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: the survey covered 40 glaciers.', kind: 'context' });
  assert.equal(plain.body.review.label, 'unklar');
  const list = await call('GET', '/api/v1/claims?topicKey=' + topicKey);
  assert.deepEqual(list.body.review.counts, { confirmed: 1, qualified: 1, unclear: 1, blocked: 0 });
  assert.deepEqual(list.body.review.withDifferences, [sst.body.id]);
  checks.push('unverified context claim: unklar; topic summary ' + JSON.stringify(list.body.review.counts));

  // 4. Validation.
  const secret = 'SYNTHETIC-not-echoed-' + Date.now();
  const bad = await ev(plain.body.id, { reportedValue: secret });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.details.field, 'reportedValue');
  assert.ok(!bad.text.includes(secret), 'submitted values are not echoed');
  checks.push('invalid reportedValue 400 naming the field without echo');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, summary: list.body.review, disputed: r }, null, 2) + '\n');
  console.log('092 research review PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
