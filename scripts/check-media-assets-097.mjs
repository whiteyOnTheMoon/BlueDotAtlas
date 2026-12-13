// Roadmap 097: media assets and rights chain API, end to end against the production build.
// 1. A new asset without documented rights is blocked in every context (no_license).
// 2. An undocumented clearance is refused (400 naming fields); clearing needs a file hash (409).
// 3. A documented clearance opens exactly the covered contexts and carries the credit;
//    the asset list filters by usable context.
// 4. A new file version voids the clearance; licenses are a history of revisions.
// 5. Admin only, same origin, no echo, duplicate 409, bad queries 400, 404, DELETE 405.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-assets-097-qa');
mkdirSync(out, { recursive: true });
const port = 3197;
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
  throw new Error('097 runs only against the disposable bda_test database with synthetic credentials');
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
  const tag = Date.now().toString(36);
  const sha = (c) => c.repeat(64);

  // 1. New asset: blocked everywhere.
  assert.equal((await fetch(origin + '/api/v1/media-assets')).status, 401);
  const created = await call('POST', '/api/v1/media-assets', {
    provider: 'synthetic_097',
    providerAssetId: 'still-' + tag,
    kind: 'image',
    title: 'Synthetic 097 satellite still',
    originUrl: 'https://media.example.org/097/' + tag,
    creator: 'Synthetic Agency',
    mimeType: 'image/jpeg',
    width: 3840,
    height: 2160,
  });
  assert.equal(created.status, 201, created.text);
  const asset = created.body;
  assert.equal(asset.license, null);
  assert.ok(Object.values(asset.rights).every((g) => !g.usable && g.reasons.join() === 'no_license'));
  checks.push('a new asset without documented rights is blocked in all 6 usage contexts (no_license)');

  // 2. Undocumented clearance and missing file hash.
  const clearance = {
    status: 'cleared',
    licenseKind: 'cc_by',
    licenseName: 'Creative Commons Attribution',
    licenseVersion: '4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionRequired: true,
    attribution: 'Synthetic Agency / CC BY 4.0',
    usageContexts: ['internal_preview', 'film'],
    checkedAt: '2026-12-13T10:00:00Z',
    reason: 'Synthetic 097 license check.',
  };
  const undocumented = await call('POST', '/api/v1/media-assets/' + asset.id + '/licenses', { status: 'cleared', licenseKind: 'unknown', attributionRequired: true, reason: 'x' });
  assert.equal(undocumented.status, 400);
  assert.deepEqual(undocumented.body.error.details.field.split(','), ['attribution', 'checkedAt', 'licenseKind', 'licenseName', 'licenseUrl', 'usageContexts']);
  const noHash = await call('POST', '/api/v1/media-assets/' + asset.id + '/licenses', clearance);
  assert.equal(noHash.status, 409);
  assert.equal(noHash.body.error.code, 'no_file_hash');
  checks.push('an undocumented clearance is refused (400 naming the 6 missing fields); clearing without a file hash is 409 no_file_hash');

  // 3. Documented clearance.
  const hashed = await call('PATCH', '/api/v1/media-assets/' + asset.id, { fileSha256: sha('c'), sizeBytes: 2_500_000 });
  assert.equal(hashed.status, 200, hashed.text);
  const ok = await call('POST', '/api/v1/media-assets/' + asset.id + '/licenses', clearance);
  assert.equal(ok.status, 201, ok.text);
  assert.equal(ok.body.license.revision, 1);
  assert.equal(ok.body.license.fileSha256, sha('c'));
  assert.deepEqual(Object.entries(ok.body.rights).filter(([, g]) => g.usable).map(([c]) => c), ['internal_preview', 'film']);
  assert.equal(ok.body.rights.film.credit, 'Synthetic Agency / CC BY 4.0');
  assert.deepEqual(ok.body.rights.thumbnail.reasons, ['context_not_covered']);
  const usable = await call('GET', '/api/v1/media-assets?provider=synthetic_097&usableFor=film');
  assert.equal(usable.status, 200);
  assert.ok(usable.body.assets.some((a) => a.id === asset.id));
  const notThumb = await call('GET', '/api/v1/media-assets?provider=synthetic_097&usableFor=thumbnail');
  assert.ok(!notThumb.body.assets.some((a) => a.id === asset.id));
  checks.push('a documented clearance opens only film and internal preview, with the credit; ?usableFor filters the list');

  // 4. New file version, history.
  const replaced = await call('PATCH', '/api/v1/media-assets/' + asset.id, { fileSha256: sha('d') });
  assert.equal(replaced.body.rights.film.usable, false);
  assert.deepEqual(replaced.body.rights.film.reasons, ['other_file_version']);
  const reblocked = await call('POST', '/api/v1/media-assets/' + asset.id + '/licenses', { status: 'blocked', licenseKind: 'cc_by', reason: 'New file not reviewed; third-party logo visible.' });
  assert.equal(reblocked.status, 201);
  const history = await call('GET', '/api/v1/media-assets/' + asset.id + '/licenses');
  assert.deepEqual(history.body.licenses.map((l) => [l.revision, l.status]), [[2, 'blocked'], [1, 'cleared']]);
  const detail = await call('GET', '/api/v1/media-assets/' + asset.id);
  assert.equal(detail.body.licenseRevisions, 2);
  assert.equal(detail.body.rights.film.status, 'blocked');
  checks.push('a new SHA-256 voids the clearance (other_file_version); revisions stay as history (2 blocked, 1 cleared)');

  // 5. Guards.
  const crossSite = await fetch(origin + '/api/v1/media-assets', { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
  const secret = 'SYNTHETIC-not-echoed-' + Date.now();
  const bad = await call('POST', '/api/v1/media-assets', { provider: secret, providerAssetId: 'x', kind: 'image', title: 't', originUrl: 'javascript:' + secret });
  assert.equal(bad.status, 400);
  assert.ok(!bad.text.includes(secret), 'submitted values are not echoed');
  assert.deepEqual(bad.body.error.details.field.split(','), ['originUrl', 'provider']);
  const dup = await call('POST', '/api/v1/media-assets', { provider: 'synthetic_097', providerAssetId: 'still-' + tag, kind: 'image', title: 't', originUrl: 'https://media.example.org/dup' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'duplicate');
  for (const q of ['?kind=poster', '?usableFor=everything', '?provider=BAD', '?x=1', '?kind=image&kind=video']) {
    assert.equal((await call('GET', '/api/v1/media-assets' + q)).status, 400, q);
  }
  assert.equal((await call('PATCH', '/api/v1/media-assets/' + asset.id, { provider: 'other' })).status, 400);
  assert.equal((await call('GET', '/api/v1/media-assets/' + randomUUID())).status, 404);
  assert.equal((await call('GET', '/api/v1/media-assets/' + randomUUID() + '/licenses')).status, 404);
  assert.equal((await call('GET', '/api/v1/media-assets/nope')).status, 400);
  assert.equal((await call('DELETE', '/api/v1/media-assets/' + asset.id, undefined, { origin })).status, 405);
  assert.equal((await call('DELETE', '/api/v1/media-assets/' + asset.id + '/licenses', undefined, { origin })).status, 405);
  checks.push('anonymous 401, cross-site 403, invalid input 400 naming fields without echo, duplicate 409, bad queries 400, identity fields not patchable, 404, DELETE 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, asset: detail.body }, null, 2) + '\n');
  console.log('097 media assets PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
