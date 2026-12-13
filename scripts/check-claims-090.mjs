// Roadmap 090: claims and evidence API, end to end against the production build.
// A synthetic topic with a key measurement and a context claim, then:
// 1. A key figure without primary evidence is visibly marked (needs_evidence, readiness false).
// 2. Secondary evidence alone cannot make it "supported" (409 claim_rule); a visible
//    uncertainty marker needs its note; primary evidence with an exact locator can.
// 3. Withdrawn evidence stays visible and the claim falls back to "unverified".
// 4. Admin only, same origin, validation without echoing values, 404/405.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-claims-090-qa');
mkdirSync(out, { recursive: true });
const port = 3190;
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
  throw new Error('090 runs only against the disposable bda_test database with synthetic credentials');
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

  // 1. Key figure without evidence.
  assert.equal((await fetch(origin + '/api/v1/claims?topicKey=' + topicKey)).status, 401);
  const created = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: central pressure fell to 902 hPa.', kind: 'measurement', value: 902, unit: 'hPa', observedAt: '2026-10-28T06:00:00Z' });
  assert.equal(created.status, 201, created.text);
  const claim = created.body;
  assert.deepEqual([claim.keyFigure, claim.status, claim.assessment.marker], [true, 'unverified', 'needs_evidence']);
  await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: the storm formed east of Barbados.', kind: 'event' });
  let list = await call('GET', '/api/v1/claims?topicKey=' + topicKey);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.readiness, { keyFigures: 1, ready: false, missing: [claim.id] });
  checks.push('key measurement without evidence: marker needs_evidence, topic readiness false (missing 1 of 1 key figures)');

  // 2. Evidence rules.
  await call('POST', '/api/v1/claims/' + claim.id + '/evidence', { kind: 'secondary', url: 'https://news.example.org/pressure', publisher: 'News Site', locator: 'paragraph 4' });
  const refused = await call('PATCH', '/api/v1/claims/' + claim.id, { status: 'supported' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'claim_rule');
  assert.equal(refused.body.error.details.field, 'key_figure_without_primary');
  const noNote = await call('PATCH', '/api/v1/claims/' + claim.id, { status: 'uncertain' });
  assert.equal(noNote.status, 409);
  const uncertain = await call('PATCH', '/api/v1/claims/' + claim.id, { status: 'uncertain', uncertaintyNote: 'Only a news estimate so far.' });
  assert.equal(uncertain.body.assessment.marker, 'uncertain');
  assert.equal((await call('GET', '/api/v1/claims?topicKey=' + topicKey)).body.readiness.ready, true);
  const primary = await call('POST', '/api/v1/claims/' + claim.id + '/evidence', { kind: 'primary', url: 'https://www.nhc.noaa.gov/text/synthetic-advisory-12.shtml', publisher: 'NOAA National Hurricane Center', locator: 'Public Advisory 12, summary block', excerpt: 'MINIMUM CENTRAL PRESSURE...902 MB', publishedAt: '2026-10-28T10:00:00Z' });
  assert.equal(primary.status, 201);
  const supported = await call('PATCH', '/api/v1/claims/' + claim.id, { status: 'supported', uncertaintyNote: null, confidence: 'high' });
  assert.equal(supported.status, 200, supported.text);
  assert.equal(supported.body.assessment.marker, 'primary_backed');
  checks.push('secondary only → "supported" refused (409 key_figure_without_primary); "uncertain" needs a note; with the note readiness is true; primary evidence with locator → supported (primary_backed)');

  // 3. Withdrawal.
  const primaryId = supported.body.evidence.find((e) => e.kind === 'primary').id;
  const withdrawn = await call('PATCH', '/api/v1/claims/' + claim.id + '/evidence/' + primaryId, { withdrawn: true });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.body.status, 'unverified');
  assert.equal(withdrawn.body.evidence.length, 2);
  assert.ok(withdrawn.body.evidence.find((e) => e.id === primaryId).withdrawnAt);
  checks.push('withdrawn primary evidence stays listed (withdrawnAt) and the claim falls back to unverified');

  // 4. Guards.
  const crossSite = await fetch(origin + '/api/v1/claims', { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
  const secret = 'SYNTHETIC-not-echoed-' + Date.now();
  const bad = await call('POST', '/api/v1/claims', { topicKey, statement: '', kind: secret, value: 'x' });
  assert.equal(bad.status, 400);
  assert.ok(!bad.text.includes(secret), 'submitted values are not echoed');
  assert.deepEqual(bad.body.error.details.field.split(',').sort(), ['kind', 'statement', 'value']);
  for (const q of ['', '?topicKey=bad', '?topicKey=' + topicKey + '&projectId=' + randomUUID(), '?x=1']) {
    assert.equal((await call('GET', '/api/v1/claims' + q)).status, 400, q);
  }
  assert.equal((await call('GET', '/api/v1/claims/' + randomUUID())).status, 404);
  assert.equal((await call('GET', '/api/v1/claims/nope')).status, 400);
  assert.equal((await call('PATCH', '/api/v1/claims/' + claim.id + '/evidence/' + primaryId, { withdrawn: false })).status, 400);
  assert.equal((await call('DELETE', '/api/v1/claims/' + claim.id, undefined, { origin })).status, 405);
  assert.equal((await call('DELETE', '/api/v1/claims/' + claim.id + '/evidence/' + primaryId, undefined, { origin })).status, 405);
  assert.equal((await call('GET', '/api/v1/claims/' + claim.id + '/evidence')).status, 405);
  checks.push('anonymous 401, cross-site 403, invalid input 400 naming fields without echoing values, bad queries 400, 404, DELETE 405 (evidence is never deleted)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, claim: withdrawn.body }, null, 2) + '\n');
  console.log('090 claims and evidence PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
