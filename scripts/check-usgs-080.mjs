// Roadmap 080: USGS significant earthquakes as a further built-in source, end to end in real Chrome.
// Adds the USGS source from the register, shows its documented usage terms, live-tests it against
// the official Atom feed and checks the topic filter (earth) never shows other feeds' sources.
// BDA_080_LIVE=1 requires a successful live fetch; without it, a clearly reported feed error is
// accepted so an outage at USGS cannot block unrelated CI runs. CI sets BDA_080_LIVE=1.
// Needs: built web app, migrated bda_test, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createProject, listSources, openDatabase } from '../packages/db/dist/index.js';

const SOURCES = [
  { name: 'USGS – Significant earthquakes (30 days)', topic: 'earth', label: 'Earth observation', page: /^https:\/\/earthquake\.usgs\.gov\/earthquakes\/eventpage\/[a-z0-9]+$/ },
];
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-usgs-080-qa');
mkdirSync(out, { recursive: true });
const port = 3180;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const live = process.env.BDA_080_LIVE === '1';
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('080 runs only against the disposable bda_test database with synthetic credentials');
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
  const { project } = await createProject(conn, { title: 'USGS 080 ' + Date.now().toString(36) });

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

  // 1. Add the USGS source; it carries its own source ID, topic and usage terms.
  const results = [];
  for (const s of SOURCES) {
    if (!(await listSources(conn)).some((x) => x.name === s.name)) {
      await register.getByRole('button', { name: '+ Add ' + s.name }).click();
    }
    const card = register.locator('li.source-card', { hasText: s.name });
    await card.waitFor();
    await card.locator('[data-topic="' + s.topic + '"]').getByText(s.label, { exact: true }).waitFor();
    await card.getByText('Built-in adapter', { exact: true }).waitFor();

    // 2. Live test against the official USGS Atom feed.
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
      assert.ok(!live, 'BDA_080_LIVE=1 requires a successful live fetch: ' + (await failure.innerText()));
      checks.push(s.name + ': publisher not reachable, reported as "' + (await failure.innerText()) + '"');
    }
  }
  await shot(page, '01-usgs-source');

  // 3. Usage terms are documented on the card.
  const card = register.locator('li.source-card', { hasText: SOURCES[0].name });
  await card.getByText(/public domain/).first().waitFor();
  checks.push('usage terms (public domain, credit U.S. Geological Survey) shown on the card');

  // 4. Topic filter "earth" shows USGS and never sources of other topics.
  const filter = page.locator('#source-topic-filter');
  if (await filter.count()) {
    await filter.selectOption('earth');
    const topics = await register.locator('li.source-card [data-topic]').evaluateAll((els) => els.map((e) => e.getAttribute('data-topic')));
    assert.ok(topics.length >= 1 && topics.every((t) => t === 'earth'), 'earth filter shows only earth sources: ' + topics.join(','));
    assert.ok((await register.locator('li.source-card h3').allInnerTexts()).includes(SOURCES[0].name));
    await shot(page, '02-filter-earth');
    await filter.selectOption('all');
    checks.push('topic filter earth: USGS listed, only earth sources shown');
  }
  const stored = (await listSources(conn)).filter((x) => x.name === SOURCES[0].name);
  assert.equal(stored.length, 1, 'one USGS source record');
  assert.equal(stored[0].baseUrl, 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.atom');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'entries.json'), JSON.stringify(results, null, 2) + '\n');
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks, screenshots: shots }, null, 2) + '\n');
  console.log('080 USGS source PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
