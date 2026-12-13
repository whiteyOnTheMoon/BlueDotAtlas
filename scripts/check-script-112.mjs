// Roadmap 112: script.v1 versions through the admin API against the production build.
// 1. A project starts without a script; the first version is saved, unchanged content is not.
// 2. A text edit becomes version 2; direction and other sections stay; old versions readable.
// 3. Stale saves (409), unknown snapshots (409) and direction inside narration (400) are refused.
// 4. Admin only, same origin, strict input, 404, 405.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createProject, openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-script-112-qa');
mkdirSync(out, { recursive: true });
const port = 3212;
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
  throw new Error('112 runs only against the disposable bda_test database with synthetic credentials');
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
  const example = JSON.parse(readFileSync(resolve(repo, 'docs/editorial/script.v1.example.json'), 'utf8'));
  const { project } = await createProject(conn, { title: 'Script 112 check ' + Date.now().toString(36) });
  const snapHash = 'c'.repeat(64);
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), snapHash],
  );
  const doc = { ...example, projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: snapHash } };
  const path = '/api/v1/projects/' + project.id + '/script';

  // 1. Empty, then first version.
  assert.equal((await fetch(origin + path)).status, 401);
  const empty = await call('GET', path);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.latest, null);
  const v1 = await call('POST', path, { document: doc, parentVersion: null, note: 'first draft' });
  assert.equal(v1.status, 201, v1.text);
  assert.equal(v1.body.version.version, 1);
  assert.equal(v1.body.version.seconds, 14.3);
  const same = await call('POST', path, { document: doc, parentVersion: 1 });
  assert.equal(same.status, 200);
  assert.equal(same.body.created, false);
  checks.push('first script.v1 version saved (201, 14.3 s expected); unchanged content creates no version');

  // 2. Editing text keeps direction and other sections; versions stay readable.
  const edited = structuredClone(v1.body.version.document);
  edited.sections[0].segments[0].text = 'The storm grew stronger overnight.';
  const v2 = await call('POST', path, { document: edited, parentVersion: 1, origin: 'edited' });
  assert.equal(v2.status, 201);
  assert.deepEqual(v2.body.version.document.sections[0].segments[0].visualIntent, doc.sections[0].segments[0].visualIntent);
  assert.deepEqual(v2.body.version.document.sections[1], v1.body.version.document.sections[1]);
  const old = await call('GET', path + '/versions/1');
  assert.equal(old.body.document.sections[0].segments[0].text, doc.sections[0].segments[0].text);
  const list = await call('GET', path);
  assert.deepEqual(list.body.versions.map((v) => [v.version, v.origin]), [[2, 'edited'], [1, 'manual']]);
  checks.push('text edit saved as version 2 with intents and the other section unchanged; version 1 still readable');

  // 3. Conflicts and validation.
  const stale = await call('POST', path, { document: doc, parentVersion: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'version_conflict');
  const wrongSnap = await call('POST', path, { document: { ...doc, basedOn: { snapshotVersion: 1, snapshotHash: 'd'.repeat(64) } }, parentVersion: 2 });
  assert.equal(wrongSnap.status, 409);
  assert.equal(wrongSnap.body.error.code, 'snapshot_mismatch');
  const secret = 'SYNTHETIC-not-echoed-' + Date.now();
  const direction = structuredClone(doc);
  direction.sections[0].segments[0].text = '[VISUAL: ' + secret + '] The storm grew.';
  const bad = await call('POST', path, { document: direction, parentVersion: 2 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'invalid_script');
  assert.ok(!bad.text.includes(secret), 'submitted values are not echoed');
  assert.match(bad.text, /direction/);
  checks.push('stale parent 409 version_conflict, unknown snapshot 409, direction in narration 400 without echo');

  // 4. Guards.
  const crossSite = await fetch(origin + path, { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
  assert.equal((await call('POST', path, { document: doc, parentVersion: 2, extra: 1 })).status, 400);
  assert.equal((await call('POST', path, { document: doc, parentVersion: 0 })).status, 400);
  assert.equal((await call('POST', path, { document: doc, parentVersion: 2, origin: 'magic' })).status, 400);
  assert.equal((await call('GET', path + '?x=1')).status, 400);
  assert.equal((await call('GET', path + '/versions/9')).status, 404);
  assert.equal((await call('GET', path + '/versions/abc')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/' + randomUUID() + '/script')).status, 404);
  assert.equal((await call('DELETE', path, undefined, { origin })).status, 405);
  assert.equal((await call('PUT', path + '/versions/1', undefined, { origin })).status, 405);
  checks.push('anonymous 401, cross-site 403, bad fields 400, unknown version/project 404, DELETE/PUT 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, latest: list.body.versions[0] }, null, 2) + '\n');
  console.log('112 script versions PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
