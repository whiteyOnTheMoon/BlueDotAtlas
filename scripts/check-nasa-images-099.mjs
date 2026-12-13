// Roadmap 099: NASA Image and Video Library in the media search, end to end in real Chrome.
// Live (CI, BDA_099_LIVE=1): a search shows NASA results with a loaded preview and the origin
// link to images.nasa.gov; details list the available files and the provider's license notes;
// "Add to library" stores the item as UNREVIEWED, blocked for every use (097 rights gate).
// Without BDA_099_LIVE an outage (e.g. a sandbox without NASA access) must be shown as a clear
// provider status while the page keeps working. Always: guards and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-nasa-images-099-qa');
mkdirSync(out, { recursive: true });
const port = 3199;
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
  throw new Error('099 runs only against the disposable bda_test database with synthetic credentials');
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
const live = process.env.BDA_099_LIVE === '1';
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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

  // 1. Providers with their terms.
  await page.getByRole('link', { name: 'Media search' }).click();
  await page.getByRole('heading', { name: 'Media search', level: 1 }).waitFor();
  const nasa = page.locator('[data-provider="nasa_images"]');
  await nasa.getByText('On', { exact: true }).waitFor();
  assert.equal(await nasa.getByRole('link', { name: 'usage terms' }).getAttribute('href'), 'https://www.nasa.gov/nasa-brand-center/images-and-media/');
  assert.match(await nasa.innerText(), /Terms checked 2026-12-13/);
  checks.push('the dashboard links to the media search; NASA Image and Video Library is listed as on, with its usage terms and check date');

  // 2. Search.
  await page.getByLabel('Search text').fill('hurricane');
  await page.getByRole('button', { name: 'Search' }).click();
  const outcome = page.locator('[data-outcome]').first();
  await outcome.waitFor({ timeout: 30_000 });
  const status = await outcome.getAttribute('data-outcome');
  if (status !== 'ok') {
    assert.ok(!live, 'live NASA search must succeed in CI: ' + (await outcome.innerText()));
    assert.equal(status, 'error');
    assert.match(await outcome.innerText(), /could not be reached|did not answer|answered with an error|slow down/);
    await page.screenshot({ path: resolve(out, 'media-search-offline.png'), fullPage: true });
    checks.push('NASA unreachable here: the outage is shown as a provider status and the page keeps working (live run in CI)');
  } else {
    const card = page.locator('[data-media-card]').first();
    await card.waitFor();
    const img = card.locator('img.media-thumb');
    await img.waitFor();
    await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 30_000 });
    assert.equal(await img.getAttribute('referrerpolicy'), 'no-referrer');
    assert.match(await img.getAttribute('src'), /^https:\/\/images-assets\.nasa\.gov\//);
    const originLink = card.getByRole('link', { name: 'images.nasa.gov' });
    assert.match(await originLink.getAttribute('href'), /^https:\/\/images\.nasa\.gov\/details\/[A-Za-z0-9._-]+$/);
    checks.push('live NASA search shows results with a loaded preview (images-assets.nasa.gov, no referrer) and the origin link to images.nasa.gov');

    // 3. Details and import as unreviewed.
    const id = await card.getAttribute('data-media-card');
    await card.getByRole('button', { name: /^Details: / }).click();
    const details = page.locator(`[data-media-details="${id}"]`);
    await details.waitFor({ timeout: 30_000 });
    assert.ok((await details.locator('[data-renditions] li').count()) > 0, 'files listed');
    await details.getByText('This is a hint for the rights review, not a clearance.').waitFor();
    assert.match(await details.innerText(), /endorsement/);
    await details.getByRole('button', { name: 'Add to library (unreviewed)' }).click();
    await details.getByRole('status').filter({ hasText: 'Added to the library as unreviewed' }).waitFor();
    await details.locator('[data-rights="unreviewed"]').waitFor();
    const lib = await call('GET', '/api/v1/media-assets?provider=nasa_images');
    const asset = lib.body.assets.find((a) => a.providerAssetId === id);
    assert.ok(asset, 'stored');
    assert.equal(asset.license.status, 'unreviewed');
    assert.equal(asset.license.revision, 1);
    assert.ok(Object.values(asset.rights).every((g) => !g.usable && g.status === 'unreviewed'));
    assert.equal(asset.originUrl, 'https://images.nasa.gov/details/' + id);
    const again = await call('POST', '/api/v1/media-assets/import', { provider: 'nasa_images', providerAssetId: id });
    assert.equal(again.status, 409);
    await page.screenshot({ path: resolve(out, 'media-search-live.png'), fullPage: true });
    checks.push(`details of ${id} list the files and the license notes (a hint, not a clearance); "Add to library" stores it unreviewed and blocked in all 6 contexts; a second import is 409`);
  }

  // 4. Accessibility.
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  checks.push('0 serious or critical axe WCAG 2.1 AA violations');

  // 5. Guards.
  assert.equal((await fetch(origin + '/api/v1/media-search?q=storm')).status, 401);
  assert.equal((await fetch(origin + '/api/v1/media-providers')).status, 401);
  const crossSite = await fetch(origin + '/api/v1/media-assets/import', { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
  for (const q of ['?q=x', '?q=storm&kinds=poster', '?q=storm&providers=BAD', '?q=storm&page=0', '?q=storm&x=1']) {
    assert.equal((await call('GET', '/api/v1/media-search' + q)).status, 400, q);
  }
  assert.equal((await call('GET', '/api/v1/media-search/unknown_provider/X1')).status, 404);
  assert.equal((await call('GET', '/api/v1/media-search/nasa_images/..%2Fetc')).status, 400);
  assert.equal((await call('POST', '/api/v1/media-assets/import', { provider: 'nasa_images' })).status, 400);
  assert.equal((await call('POST', '/api/v1/media-assets/import', { provider: 'nasa_images', providerAssetId: 'X1', extra: 1 })).status, 400);
  assert.equal((await call('DELETE', '/api/v1/media-search', undefined, { origin })).status, 405);
  assert.equal((await call('GET', '/api/v1/media-assets/import')).status, 405);
  checks.push('anonymous 401, cross-site 403, invalid searches and imports 400, unknown provider 404, path tricks 400, 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks }, null, 2) + '\n');
  console.log('099 NASA media search PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
