// Roadmap 078: NASA Earth Observatory as the first pilot source, end to end in real Chrome.
// Adds the built-in source from the register, runs the live test against the official feed
// (science.nasa.gov) and checks that current entries appear with original link and date.
// BDA_078_LIVE=1 requires a successful live fetch; without it, a clearly reported feed error
// (publisher unreachable) is accepted so an outage at NASA cannot block unrelated CI runs.
// Needs: built web app, migrated bda_test, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, listSources, openDatabase } from '../packages/db/dist/index.js';

const FEED = 'https://science.nasa.gov/feed/earth-observatory/image-of-the-day';
const NAME = 'NASA Earth Observatory – Image of the Day';
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-nasa-eo-078-qa');
mkdirSync(out, { recursive: true });
const port = 3178;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const live = process.env.BDA_078_LIVE === '1';
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('078 runs only against the disposable bda_test database with synthetic credentials');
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
  const { project } = await createProject(conn, { title: 'NASA EO 078 ' + Date.now().toString(36) });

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

  // 1. Add the vetted source with one click; it starts inactive with the documented terms.
  const existing = (await listSources(conn)).find((s) => s.baseUrl === FEED);
  if (!existing) {
    await register.getByRole('heading', { name: 'Built-in sources' }).waitFor();
    await register.getByRole('button', { name: '+ Add ' + NAME }).click();
  }
  const card = register.locator('li.source-card', { hasText: NAME });
  await card.waitFor();
  await card.getByText('Built-in adapter', { exact: true }).waitFor();
  await card.getByText('Acknowledge', { exact: false }).or(card.getByText('Credit "NASA Earth Observatory"', { exact: false })).first().waitFor();
  assert.equal(await card.locator('[data-warning="fetch_not_connected"]').count(), 0, 'built-ins have a live test');
  await register.getByRole('button', { name: '+ Add ' + NAME }).waitFor({ state: 'detached' });
  const stored = (await listSources(conn)).filter((s) => s.baseUrl === FEED);
  assert.equal(stored.length, 1, 'exactly one NASA EO source');
  if (!existing) assert.equal(stored[0].active, false, 'added inactive');
  checks.push('built-in NASA EO source added from the register (inactive, usage terms, fixed official address)');
  await shot(page, '01-nasa-eo-added');

  // 2. Live test against the official feed.
  await card.getByRole('button', { name: 'Test' }).click();
  const liveBox = card.locator('.source-live');
  const failure = card.locator('.source-message', { hasText: 'Test failed:' });
  await liveBox.or(failure).first().waitFor({ timeout: 30000 });
  if (await liveBox.count()) {
    const items = card.locator('.source-live-items li');
    const n = await items.count();
    assert.ok(n >= 1 && n <= 5, 'one to five latest entries shown, got ' + n);
    const rows = await items.evaluateAll((lis) =>
      lis.map((li) => ({ href: li.querySelector('a')?.href ?? '', text: li.textContent ?? '' })),
    );
    for (const row of rows) {
      assert.match(row.href, /^https:\/\/science\.nasa\.gov\/earth\/earth-observatory\/[^/]+/, 'original EO link');
      assert.match(row.text, /\d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}/, 'publication date shown');
    }
    const newest = await conn.pool.query('select last_success_at from news_sources where id = $1', [stored[0].id]);
    assert.ok(newest.rows[0].last_success_at instanceof Date, 'last success recorded');
    await card.getByText('Last successful fetch').waitFor();
    assert.doesNotMatch(await card.locator('dd').nth(1).innerText(), /^Never$/);
    checks.push('live test: ' + n + ' current EO entries with original link and publication date; last success stored');
    writeFileSync(resolve(out, 'entries.json'), JSON.stringify(rows, null, 2) + '\n');
  } else {
    assert.ok(!live, 'BDA_078_LIVE=1 requires a successful live fetch: ' + (await failure.innerText()));
    checks.push('live test: publisher not reachable, reported as "' + (await failure.innerText()) + '"');
  }
  await shot(page, '02-nasa-eo-live-test');

  // 3. API sources without a vetted provider get no live fetch (082); anonymous access is refused.
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const created = await fetch(origin + '/api/v1/sources', {
    method: 'POST',
    headers: { Cookie: cookies, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Custom API 078 ' + Date.now(), kind: 'api', baseUrl: 'https://api.example.org/v1', apiKeyRef: 'BDA_SOURCE_EXAMPLE_078', usageTerms: 'synthetic' }),
  });
  assert.equal(created.status, 201);
  const custom = await created.json();
  const refused = await fetch(origin + '/api/v1/sources/' + custom.id + '/test', {
    method: 'POST', headers: { Cookie: cookies, origin, 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error.code, 'live_test_unavailable');
  const unknown = await fetch(origin + '/api/v1/sources', {
    method: 'POST', headers: { Cookie: cookies, origin, 'content-type': 'application/json' }, body: '{"builtIn":"nope"}',
  });
  assert.equal(unknown.status, 400);
  for (const headers of [{}, { Cookie: '__Host-bda-session=' + 'a'.repeat(43) }]) {
    const r = await fetch(origin + '/api/v1/sources/' + stored[0].id + '/test', { method: 'POST', headers: { ...headers, origin } });
    assert.equal(r.status, 401);
  }
  const cross = await fetch(origin + '/api/v1/sources/' + stored[0].id + '/test', {
    method: 'POST', headers: { Cookie: cookies, origin: 'https://evil.example' },
  });
  assert.equal(cross.status, 403);
  checks.push('API source without a vetted provider → 409; unknown built-in → 400; anonymous → 401; cross-origin → 403');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks, screenshots: shots }, null, 2) + '\n');
  console.log('078 NASA Earth Observatory PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
