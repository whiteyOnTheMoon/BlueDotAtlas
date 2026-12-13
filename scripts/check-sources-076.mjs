// Roadmap 076: source register in studio step 2, end to end in real Chrome.
// Add (RSS and API), refuse raw keys, activate/deactivate, edit, test, and the same register
// in a second project without any per-video setup. No feed is fetched; no external request.
// Needs: built web app, migrated bda_test, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, listSources, openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-sources-076-qa');
mkdirSync(out, { recursive: true });
const port = 3176;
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
  throw new Error('076 runs only against the disposable bda_test database with synthetic credentials');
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
const tag = Date.now().toString(36).toUpperCase();
// Synthetic, key-shaped values that must never be stored or echoed anywhere.
const RAW_KEYS = ['sk' + '-qa076-' + tag.toLowerCase() + '-0123456789abcdef', 'QA076RAWKEY' + tag + 'abcdef0123456789'];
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
  const { project: first } = await createProject(conn, { title: 'Sources 076 A ' + tag });
  const { project: second } = await createProject(conn, { title: 'Sources 076 B ' + tag });
  const before = (await listSources(conn)).length;

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => { pageErrors.push('unexpected dialog: ' + d.message()); void d.dismiss(); });
  const apiBodies = [];
  page.on('response', async (r) => {
    if (r.url().includes('/api/v1/sources')) apiBodies.push(await r.text().catch(() => ''));
  });

  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');

  // 1. Step 2 of project A shows the shared register.
  await page.goto(browserOrigin + '/admin/projects/' + first.id + '/studio/news-sources');
  const register = page.locator('#source-register');
  await register.getByRole('heading', { name: 'Source register' }).waitFor();
  await register.getByText('shared by every video', { exact: false }).waitFor();
  if (before === 0) {
    await page.locator('[data-ui-state="empty"]').getByText('No sources yet').waitFor();
    checks.push('empty register shows "No sources yet" with an add action');
  }
  await shot(page, '01-step2-register');

  // 2. Add an RSS source through the form.
  const rssName = 'QA 076 Earth feed ' + tag;
  await register.getByRole('button', { name: '+ Add source' }).click();
  await page.locator('#new-source-name').fill(rssName);
  await page.locator('#new-source-url').fill('https://feeds.example.org/qa-076/earth.rss');
  await page.locator('#new-source-terms').fill('Synthetic QA source. Credit the publisher; no live fetch in this test.');
  await page.locator('#new-source-interval').fill('360');
  await shot(page, '02-add-form');
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  const rssCard = register.locator('li.source-card', { hasText: rssName });
  await rssCard.waitFor();
  await rssCard.getByText('Inactive', { exact: true }).waitFor();
  await rssCard.locator('[data-warning="inactive"]').waitFor();
  await register.getByText('Added ' + rssName).waitFor();
  checks.push('add: RSS source created inactive by default, with a plain-language note');

  // 3. Raw keys and credential URLs are refused with field help; nothing is stored.
  const apiName = 'QA 076 Events API ' + tag;
  await register.getByRole('button', { name: '+ Add source' }).click();
  await page.locator('#new-source-name').fill(apiName);
  await page.locator('#new-source-kind').selectOption('api');
  await page.locator('#new-source-url').fill('https://api.example.org/qa-076/events');
  await page.locator('#new-source-terms').fill('Synthetic API; the key stays on the server.');
  for (const raw of RAW_KEYS) {
    await page.locator('#new-source-key').fill(raw);
    await page.getByRole('button', { name: 'Add source', exact: true }).click();
    await page.locator('#new-source-error').getByText('enter only the NAME of the server-side key', { exact: false }).waitFor();
  }
  await page.locator('#new-source-key').fill('');
  await page.locator('#new-source-url').fill('https://api.example.org/qa-076/events?api_key=' + RAW_KEYS[0]);
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  await page.locator('#new-source-error').getByText('must not contain a user name, password, key or token', { exact: false }).waitFor();
  await page.locator('#new-source-url').fill('https://api.example.org/qa-076/events');
  await page.locator('#new-source-active').check();
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  await page.locator('#new-source-error').getByText('An active API source needs a key reference', { exact: false }).waitFor();
  await shot(page, '03-raw-key-refused');
  assert.equal((await listSources(conn)).filter((s) => s.name === apiName).length, 0, 'refused input stores nothing');
  await page.locator('#new-source-key').fill('bda_source_qa076_events_key');
  assert.equal(await page.locator('#new-source-key').inputValue(), 'BDA_SOURCE_QA076_EVENTS_KEY', 'reference is upper-cased');
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  const apiCard = register.locator('li.source-card', { hasText: apiName });
  await apiCard.waitFor();
  await apiCard.getByText('Active', { exact: true }).waitFor();
  await apiCard.locator('[data-key-status="referenced"]').getByText('BDA_SOURCE_QA076_EVENTS_KEY').waitFor();
  checks.push('raw keys (' + RAW_KEYS.length + ' formats), credential URL and keyless active API refused with field help; reference-only API source added active');

  // 4. Activate, deactivate, edit, test.
  await rssCard.getByRole('button', { name: 'Activate' }).click();
  await rssCard.getByText('Active', { exact: true }).waitFor();
  await rssCard.locator('[data-warning="never_fetched"]').waitFor();
  await apiCard.getByRole('button', { name: 'Deactivate' }).click();
  await apiCard.getByText('Inactive', { exact: true }).waitFor();
  await rssCard.getByRole('button', { name: 'Edit' }).click();
  const editPrefix = '#edit-' + (await rssCard.getAttribute('aria-labelledby')).slice('source-'.length, -'-name'.length);
  await page.locator(editPrefix + '-interval').fill('60');
  await page.locator(editPrefix + '-name').fill(rssName + ' (edited)');
  await shot(page, '04-edit');
  await rssCard.getByRole('button', { name: 'Save changes' }).click();
  await rssCard.getByText('Saved.').waitFor();
  await rssCard.getByText('every 1 h').waitFor();
  await rssCard.getByRole('heading', { name: rssName + ' (edited)' }).waitFor();
  // Since 081 a custom RSS source is fetched live; the synthetic host does not exist, so the
  // test reports a clear failure. API sources still only check their configuration (082).
  await rssCard.getByRole('button', { name: 'Test' }).click();
  await rssCard.getByText('Test failed:', { exact: false }).waitFor({ timeout: 30000 });
  assert.equal(await rssCard.locator('[data-warning="fetch_not_connected"]').count(), 0);
  await apiCard.getByRole('button', { name: 'Test' }).click();
  await apiCard.getByText('Configuration checked', { exact: false }).waitFor();
  await apiCard.locator('[data-warning="fetch_not_connected"]').waitFor();
  const stored = (await listSources(conn)).filter((s) => s.name.includes(tag));
  assert.deepEqual(
    stored.map((s) => [s.name, s.active, s.fetchIntervalMinutes, s.apiKey.ref]).sort(),
    [[apiName, false, 360, 'BDA_SOURCE_QA076_EVENTS_KEY'], [rssName + ' (edited)', true, 60, null]].sort(),
  );
  checks.push('activate, deactivate, edit (name, interval) and test work and are stored');
  await shot(page, '05-cards');

  // 5. Project B sees the same register without any setup.
  await page.goto(browserOrigin + '/admin/projects/' + second.id + '/studio/news-sources');
  const registerB = page.locator('#source-register');
  await registerB.locator('li.source-card', { hasText: rssName + ' (edited)' }).getByText('Active', { exact: true }).waitFor();
  await registerB.locator('li.source-card', { hasText: apiName }).getByText('Inactive', { exact: true }).waitFor();
  checks.push('second project shows the same sources and states with no per-video configuration');
  await shot(page, '06-second-project');

  // 6. No raw key value in any API response or page.
  const html = await page.content();
  for (const raw of RAW_KEYS) {
    assert.ok(!html.includes(raw), 'page never shows a raw key');
    assert.ok(apiBodies.every((b) => !b.includes(raw)), 'API never echoes a raw key');
  }
  assert.ok(apiBodies.length >= 8, 'source API responses were recorded');
  checks.push(apiBodies.length + ' source API responses and the page contain no raw key value');

  // 7. Wrong access: no session → 401; cross-origin change → 403.
  const forged = { Cookie: '__Host-bda-session=' + 'a'.repeat(43) };
  for (const headers of [{}, forged]) {
    assert.equal((await fetch(origin + '/api/v1/sources', { headers })).status, 401);
    assert.equal((await fetch(origin + '/api/v1/sources/' + stored[0].id, { headers })).status, 401);
    const post = await fetch(origin + '/api/v1/sources', {
      method: 'POST', headers: { ...headers, origin, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(post.status, 401);
    assert.doesNotMatch(await post.text(), new RegExp(tag));
  }
  const cookies = await context.cookies();
  const session = cookies.map((c) => c.name + '=' + c.value).join('; ');
  const cross = await fetch(origin + '/api/v1/sources/' + stored[0].id, {
    method: 'PATCH', headers: { Cookie: session, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: '{"active":false}',
  });
  assert.equal(cross.status, 403, 'cross-origin change refused');
  checks.push('anonymous/forged session → 401 on list, detail and create; cross-origin PATCH → 403');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, screenshots: shots }, null, 2) + '\n');
  console.log('076 source register PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
