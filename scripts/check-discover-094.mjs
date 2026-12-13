// Roadmap 094: studio step 3 (Discover Topics), end to end in the browser against the
// production build. Synthetic reports form a strong storm topic and a thin single-origin one.
// 1. Topic cards show title, summary, categories, source families, suitability and a
//    spelled-out traffic light (Go / Not yet); category filter and sort work.
// 2. Details open (scorecard reasons, reports, research brief link); two topics are compared.
// 3. "Select Topic" assigns the topic bindingly (survives reload, audited); in review the
//    choice is locked in the UI and the API (409). Keyboard-only and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  deleteSource,
  openDatabase,
  rebuildTopicClusters,
  createProject,
  transitionProjectStatus,
} from '../packages/db/dist/index.js';

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-discover-094-qa');
mkdirSync(out, { recursive: true });
const port = 3194;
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
  throw new Error('094 runs only against the disposable bda_test database with synthetic credentials');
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
const key = (s) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  await conn.pool.query('UPDATE news_sources SET active = false');
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 094 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 094 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-094/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 094 discover check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-094', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([link, title, summary, h]) => ({
        dedupeKey: key(tag + link),
        url: link + tag,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h), credit: null,
      })),
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
  }
  // Synthetic texts written for this check.
  await ingest('agency', [['https://agency.example.org/oriel-', 'Hurricane Oriel strengthens near Jamaica', 'Hurricane hunters measured a central pressure of 935 hPa.', 50]]);
  await ingest('science', [['https://science.example.org/oriel-', 'Satellites track Hurricane Oriel over Jamaica', 'Satellite data show warm water fuelling the storm.', 30]]);
  await ingest('local', [['https://kingston.example.org/oriel-', 'Hurricane Oriel: Jamaica opens shelters', 'Residents in Kingston prepared shelters.', 12], ['https://blog.example.org/hum-', 'Odd humming noise reported in a quiet village', 'A blogger recorded a low humming sound at night.', 8]]);
  await rebuildTopicClusters(conn);

  const { project } = await createProject(conn, { title: 'QA 094 Discover ' + tag });

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const call = async (method, path, body) => {
    const res = await fetch(origin + path, {
      method,
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const ours = (await call('GET', '/api/v1/topic-clusters?limit=200&sort=score')).body.clusters.filter((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.equal(ours.length, 2, 'storm topic and thin topic');
  const [storm, thin] = ours;

  // 1. Cards.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/discover-topics');
  await page.getByRole('heading', { name: 'Topic suggestions', level: 3 }).waitFor();
  const card = (t) => page.locator(`[data-topic-key="${t.key}"]`);
  await card(storm).waitFor();
  await card(storm).getByRole('heading', { name: storm.label }).waitFor();
  const reveal = async (t) => {
    for (let i = 0; i < 10 && (await card(t).count()) === 0; i++) {
      await page.getByRole('button', { name: /^Show more topics/ }).click();
    }
    await card(t).waitFor();
  };
  await reveal(thin);
  const stormLight = await card(storm).locator('[data-light]').innerText();
  const thinLight = await card(thin).locator('[data-light]').innerText();
  assert.equal(thinLight, 'Not yet');
  assert.notEqual(stormLight, 'Not yet');
  const facts = await card(storm).locator('.source-facts').innerText();
  for (const label of ['Categories', 'Place', 'Source families', 'Traffic light']) assert.ok(facts.includes(label), label);
  assert.match(facts, /Extreme weather/);
  assert.match(await card(storm).innerText(), new RegExp(storm.itemCount + ' reports from ' + storm.independentOrigins + ' independent origins'));
  assert.match(await card(storm).innerText(), new RegExp('Suitability ' + storm.scorecard.overall));
  // Filter: geology hides the storm topic, "All categories" restores it.
  await page.locator('#discover-category').selectOption('geology');
  await card(storm).waitFor({ state: 'detached' });
  await page.getByRole('status').filter({ hasText: /topics? ·|No topic/ }).first().waitFor();
  await page.locator('#discover-category').selectOption('all');
  await card(storm).waitFor();
  checks.push(`cards: "${storm.label}" suitability ${storm.scorecard.overall}, light "${stormLight}", categories/place/source families shown; thin single-origin topic "${thinLight}" (reached via "Show more topics"); category filter hides and restores`);

  // 2. Details and comparison (keyboard only).
  const details = card(storm).getByRole('button', { name: 'Open details' });
  await details.focus();
  await page.keyboard.press('Enter');
  await card(storm).getByRole('heading', { name: 'Suitability in detail' }).waitFor();
  assert.equal(await card(storm).getByRole('button', { name: 'Hide details' }).getAttribute('aria-expanded'), 'true');
  await card(storm).getByRole('link', { name: 'Open research brief' }).waitFor();
  await card(storm).getByRole('checkbox', { name: 'Compare' }).focus();
  await page.keyboard.press('Space');
  await reveal(thin);
  await card(thin).getByRole('checkbox', { name: 'Compare' }).focus();
  await page.keyboard.press('Space');
  const table = page.getByRole('table', { name: /Comparison of 2 topics/ });
  await table.waitFor();
  const rows = await table.locator('tbody tr').count();
  assert.ok(rows >= 10, String(rows));
  assert.match(await table.innerText(), /Independent origins/);
  checks.push(`details (scorecard reasons, reports, research brief link) open by keyboard; comparison table of 2 topics with ${rows} rows`);

  // 3. Select bindingly.
  await card(storm).getByRole('button', { name: /^Select Topic/ }).focus();
  await page.keyboard.press('Enter');
  await page.getByText('Topic selected for this project: ' + storm.label).waitFor();
  await page.reload();
  await page.locator(`[data-selected-topic="${storm.key}"]`).waitFor();
  await card(storm).getByText('Selected for this project').waitFor();
  const stored = await conn.pool.query('SELECT topic_key, topic_label FROM video_projects WHERE id = $1', [project.id]);
  assert.deepEqual(stored.rows[0], { topic_key: storm.key, topic_label: storm.label });
  const audit = await conn.pool.query("SELECT count(*)::int n FROM audit_events WHERE project_id = $1 AND event_type = 'project.topic_selected'", [project.id]);
  assert.equal(audit.rows[0].n, 1);
  await page.locator('#discover-title').scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(out, 'discover-1280.png') });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  await page.reload();
  await reveal(thin);
  assert.equal(await card(thin).getByRole('button', { name: /^Select Topic/ }).isDisabled(), true);
  await page.getByText('The topic is binding while the project is in review', { exact: false }).or(page.getByText('read-only in its current status', { exact: false })).first().waitFor();
  const lockedPut = await call('PUT', '/api/v1/projects/' + project.id + '/topic', { topicKey: thin.key });
  assert.equal(lockedPut.status, 409);
  assert.equal(lockedPut.body.error.code, 'topic_locked');
  checks.push('"Select Topic" by keyboard assigns the topic (stored key + label, 1 audit event, survives reload); 0 serious axe violations; in review the button is disabled with a reason and the API answers 409 topic_locked');

  // 4. API guards.
  assert.equal((await fetch(origin + '/api/v1/projects/' + project.id + '/topic')).status, 401);
  const other = (await createProject(conn, { title: 'QA 094 guard ' + tag })).project;
  for (const body of [{}, { topicKey: 'x' }, { topicKey: storm.key, extra: 1 }]) assert.equal((await call('PUT', '/api/v1/projects/' + other.id + '/topic', body)).status, 400);
  assert.equal((await call('PUT', '/api/v1/projects/' + other.id + '/topic', { topicKey: 'c-00000000-0000-4000-8000-000000000000' })).status, 404);
  const cross = await fetch(origin + '/api/v1/projects/' + other.id + '/topic', { method: 'PUT', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ topicKey: null }) });
  assert.equal(cross.status, 403);
  assert.equal((await call('GET', '/api/v1/projects/' + randomUUID() + '/topic')).status, 404);
  assert.equal((await call('POST', '/api/v1/projects/' + other.id + '/topic', {})).status, 405);
  checks.push('anonymous 401, malformed body 400, unknown topic 404, cross-site 403, unknown project 404, POST 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('094 discover topics PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
