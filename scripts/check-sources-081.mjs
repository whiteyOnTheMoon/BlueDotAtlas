// Roadmap 081: custom RSS sources with SSRF protection, end to end in real Chrome.
// 1. The add-source form refuses private, loopback, link-local/metadata and internal addresses,
//    odd ports and schemes with a plain reason; nothing is stored.
// 2. The API refuses the same addresses on create and on edit (400 unsafe_url, field baseUrl).
// 3. A custom public feed is saved and live-tested (entries with link and date).
// 4. An address that delivers an HTML page instead of a feed is refused by the live test.
// BDA_081_LIVE=1 requires the live fetch in step 3 to succeed (CI); without it a clearly reported
// feed error is accepted. Feeds used: public NASA and NOAA pages, metadata only.
// Needs: built web app, migrated bda_test, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, listSources, openDatabase } from '../packages/db/dist/index.js';

const PUBLIC_FEED = 'https://science.nasa.gov/feed/';
const HTML_PAGE = 'https://www.gfdl.noaa.gov/';
const UNSAFE = [
  ['http://127.0.0.1/feed.xml', 'private or reserved network'],
  ['http://169.254.169.254/latest/meta-data/', 'private or reserved network'],
  ['http://[::1]/feed.xml', 'private or reserved network'],
  ['http://[::ffff:10.0.0.1]/feed.xml', 'private or reserved network'],
  ['http://2130706433/feed.xml', 'private or reserved network'],
  ['http://192.168.1.1/rss', 'private or reserved network'],
  ['http://localhost:3181/admin', 'Internal host names'],
  ['http://db.internal/feed', 'Internal host names'],
  ['http://intranet/feed', 'Internal host names'],
  ['https://science.nasa.gov:8443/feed/', 'standard ports'],
];
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-sources-081-qa');
mkdirSync(out, { recursive: true });
const port = 3181;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const live = process.env.BDA_081_LIVE === '1';
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('081 runs only against the disposable bda_test database with synthetic credentials');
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

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  const { project } = await createProject(conn, { title: 'Custom RSS 081 ' + tag });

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
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/news-sources');
  const register = page.locator('#source-register');
  await register.getByRole('heading', { name: 'Source register' }).waitFor();
  const before = (await listSources(conn)).length;

  // 1. The form refuses unsafe addresses with a plain reason.
  const name = 'QA 081 custom ' + tag;
  await register.getByRole('button', { name: '+ Add source' }).click();
  await page.locator('#new-source-name').fill(name);
  await page.locator('#new-source-terms').fill('Public NASA feed used for a QA check; metadata only, credit NASA.');
  for (const [url, reason] of UNSAFE) {
    await page.locator('#new-source-url').fill(url);
    await page.getByRole('button', { name: 'Add source', exact: true }).click();
    await page.locator('#new-source-error').getByText(reason, { exact: false }).waitFor();
    if (url.includes('169.254')) await shot(page, '01-metadata-address-refused');
  }
  assert.equal((await listSources(conn)).length, before, 'refused addresses store nothing');
  checks.push('form refuses ' + UNSAFE.length + ' unsafe addresses (loopback, metadata, IPv6, mapped, decimal IP, private, internal names, port) with a reason; nothing stored');

  // 2. The API refuses them as well, on create and on edit.
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const headers = { Cookie: cookies, origin, 'content-type': 'application/json' };
  for (const [url] of UNSAFE) {
    const r = await fetch(origin + '/api/v1/sources', {
      method: 'POST', headers, body: JSON.stringify({ name: 'API 081 ' + tag, kind: 'rss', baseUrl: url, usageTerms: 'synthetic' }),
    });
    assert.equal(r.status, 400, url);
    const body = await r.json();
    assert.equal(body.error.code, 'unsafe_url', url);
    assert.equal(body.error.details.field, 'baseUrl');
    assert.ok(!JSON.stringify(body).includes(url), 'the refused address is not echoed');
  }

  // 3. A public custom feed is saved and live-tested.
  await page.locator('#new-source-url').fill(PUBLIC_FEED);
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  const card = register.locator('li.source-card', { hasText: name });
  await card.waitFor();
  await card.getByText('Custom (no topic)', { exact: true }).waitFor();
  const stored = (await listSources(conn)).find((s) => s.name === name);
  const patch = await fetch(origin + '/api/v1/sources/' + stored.id, {
    method: 'PATCH', headers, body: JSON.stringify({ baseUrl: 'http://10.1.2.3/feed' }),
  });
  assert.equal(patch.status, 400);
  assert.equal((await patch.json()).error.code, 'unsafe_url');
  assert.equal((await listSources(conn)).find((s) => s.id === stored.id).baseUrl, PUBLIC_FEED, 'edit to a private address is refused');
  checks.push('API: create and edit with unsafe addresses → 400 unsafe_url (field baseUrl, address not echoed)');

  await card.getByRole('button', { name: 'Test' }).click();
  const liveBox = card.locator('.source-live');
  const failure = card.locator('.source-message', { hasText: 'Test failed:' });
  await liveBox.or(failure).first().waitFor({ timeout: 30000 });
  if (await liveBox.count()) {
    const rows = await card.locator('.source-live-items li a').evaluateAll((as) => as.map((a) => a.href));
    assert.ok(rows.length >= 1, 'entries shown');
    for (const href of rows) assert.match(href, /^https:\/\//);
    checks.push('custom public feed saved and live-tested: ' + rows.length + ' entries with links');
  } else {
    assert.ok(!live, 'BDA_081_LIVE=1 requires a successful live fetch: ' + (await failure.innerText()));
    checks.push('custom public feed saved; publisher not reachable, reported as "' + (await failure.innerText()) + '"');
  }
  await shot(page, '02-custom-feed-live-test');

  // 4. A page that is not a feed is refused by the live test.
  const htmlName = 'QA 081 html page ' + tag;
  const created = await fetch(origin + '/api/v1/sources', {
    method: 'POST', headers, body: JSON.stringify({ name: htmlName, kind: 'rss', baseUrl: HTML_PAGE, usageTerms: 'QA check: an HTML page must be refused.' }),
  });
  assert.equal(created.status, 201);
  await page.reload();
  const htmlCard = register.locator('li.source-card', { hasText: htmlName });
  await htmlCard.getByRole('button', { name: 'Test' }).click();
  const htmlFailure = htmlCard.locator('.source-message', { hasText: 'Test failed:' });
  await htmlFailure.waitFor({ timeout: 30000 });
  const text = await htmlFailure.innerText();
  if (live) assert.match(text, /does not deliver a feed/);
  else assert.match(text, /does not deliver a feed|could not be reached|did not answer/);
  await shot(page, '03-html-page-refused');
  checks.push('HTML page as feed address → live test refused ("' + text + '")');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks, screenshots: shots }, null, 2) + '\n');
  console.log('081 custom RSS SSRF PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
