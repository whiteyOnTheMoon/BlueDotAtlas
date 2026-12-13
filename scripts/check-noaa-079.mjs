// Roadmap 079: NOAA feeds as separate sources per topic area, end to end in real Chrome.
// Adds NOAA Ocean Facts (ocean) and NOAA GFDL news (climate) from the register, live-tests each
// against its official feed and checks that the register filters by topic without mixing feeds.
// BDA_079_LIVE=1 requires successful live fetches; without it, a clearly reported feed error is
// accepted so an outage at NOAA cannot block unrelated CI runs.
// Needs: built web app, migrated bda_test, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, listSources, openDatabase } from '../packages/db/dist/index.js';

const SOURCES = [
  { name: 'NOAA Ocean Service – Ocean Facts', topic: 'ocean', label: 'Ocean', page: /^https:\/\/oceanservice\.noaa\.gov\/facts\/.+/ },
  { name: 'NOAA GFDL – Climate research news', topic: 'climate', label: 'Climate', page: /^https:\/\/www\.gfdl\.noaa\.gov\/news\/.+/ },
];
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-noaa-079-qa');
mkdirSync(out, { recursive: true });
const port = 3179;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const live = process.env.BDA_079_LIVE === '1';
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('079 runs only against the disposable bda_test database with synthetic credentials');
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
  const { project } = await createProject(conn, { title: 'NOAA 079 ' + Date.now().toString(36) });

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

  // 1. Add both NOAA sources; each is its own source with its own topic.
  const results = [];
  for (const s of SOURCES) {
    if (!(await listSources(conn)).some((x) => x.name === s.name)) {
      await register.getByRole('button', { name: '+ Add ' + s.name }).click();
    }
    const card = register.locator('li.source-card', { hasText: s.name });
    await card.waitFor();
    await card.locator('[data-topic="' + s.topic + '"]').getByText(s.label, { exact: true }).waitFor();
    await card.getByText('Built-in adapter', { exact: true }).waitFor();

    // 2. Live test against the official NOAA feed.
    await card.getByRole('button', { name: 'Test' }).click();
    const liveBox = card.locator('.source-live');
    const failure = card.locator('.source-message', { hasText: 'Test failed:' });
    await liveBox.or(failure).first().waitFor({ timeout: 30000 });
    if (await liveBox.count()) {
      const rows = await card.locator('.source-live-items li').evaluateAll((lis) =>
        lis.map((li) => ({ href: li.querySelector('a')?.href ?? '', text: li.textContent ?? '' })),
      );
      assert.ok(rows.length >= 1, s.name + ': entries shown');
      for (const row of rows) {
        assert.match(row.href, s.page, s.name + ': link belongs to this feed only');
        assert.match(row.text, /\d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}/, 'publication date shown');
      }
      results.push({ source: s.name, topic: s.topic, rows });
      checks.push(s.name + ': live test shows ' + rows.length + ' entries, all from its own feed (' + s.topic + ')');
    } else {
      assert.ok(!live, 'BDA_079_LIVE=1 requires a successful live fetch: ' + (await failure.innerText()));
      checks.push(s.name + ': publisher not reachable, reported as "' + (await failure.innerText()) + '"');
    }
  }
  await shot(page, '01-noaa-sources');

  // 3. Topic filter: each topic shows only its own source.
  const filter = page.locator('#source-topic-filter');
  for (const s of SOURCES) {
    await filter.selectOption(s.topic);
    const names = await register.locator('li.source-card h3').allInnerTexts();
    assert.deepEqual(names, [s.name], 'topic ' + s.topic + ' shows only ' + s.name);
    await register.getByText('(' + s.label + ')', { exact: false }).waitFor();
  }
  await shot(page, '02-filter-climate');
  await filter.selectOption('all');
  assert.ok((await register.locator('li.source-card').count()) >= 2);
  const stored = (await listSources(conn)).filter((x) => SOURCES.some((s) => s.name === x.name));
  assert.equal(stored.length, 2, 'two separate NOAA sources');
  assert.notEqual(stored[0].id, stored[1].id);
  checks.push('topic filter: Ocean shows only Ocean Facts, Climate only GFDL; two separate source records');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'entries.json'), JSON.stringify(results, null, 2) + '\n');
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks, screenshots: shots }, null, 2) + '\n');
  console.log('079 NOAA sources PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
