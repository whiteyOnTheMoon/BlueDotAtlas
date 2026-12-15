// Roadmap 132: sources in studio step 2 for repeated productions, in real Chrome. The shared
// register is set up once; a first video freezes the active sources with its topic snapshot.
// A deliberate change in the register (deactivating a source in step 2) shows up as a
// difference for that video but never changes its snapshot. A second video needs no set-up:
// step 2 already shows the register, and its snapshot freezes the register as it is now.
// Configuration changes are revisions; fetch runs are not. axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import {
  claimDueSource,
  completeSourceFetch,
  createProject,
  createSource,
  openDatabase,
  rebuildTopicClusters,
  sourceRevisions,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-source-register-132-qa');
mkdirSync(out, { recursive: true });
const port = 3232;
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
  throw new Error('132 runs only against the disposable bda_test database with synthetic credentials');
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
const tag = Date.now().toString(36);
const key = (s) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  // 0. The shared register, set up once: two synthetic RSS sources with one storm each.
  await conn.pool.query('UPDATE news_sources SET active = false WHERE active');
  const sources = {};
  for (const [name, title, h] of [
    ['agency', 'Hurricane Ilse strengthens near the Azores', 40],
    ['science', 'Satellites track Hurricane Ilse near the Azores', 30],
  ]) {
    const source = await createSource(conn, {
      name: 'QA 132 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-132/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 60,
      active: true,
      usageTerms: 'Synthetic QA source for the 132 register check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    // Synthetic texts written for this check.
    await completeSourceFetch(conn, claim, {
      worker: 'qa-132', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: [{ dedupeKey: key(tag + name), url: 'https://' + name + '.example.org/ilse-' + tag, title: title + ' [' + tag + ']',
        summary: 'Synthetic report about Hurricane Ilse near the Azores.', author: null, publishedAt: hoursAgo(h), credit: null }],
    });
    sources[name] = source;
  }
  await rebuildTopicClusters(conn);
  assert.deepEqual((await sourceRevisions(conn, sources.agency.id)).map((r) => r.change), ['created'], 'a fetch run is not a configuration change');

  browser = await chromium.launch({ headless: true, ...(process.env.CI ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((x) => x.name + '=' + x.value).join('; ');
  const call = async (method, path, body, extra = {}) => {
    const res = await fetch(origin + path, {
      method,
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    return { status: res.status, body: json };
  };
  const axeCheck = async () => {
    await page.addScriptTag({ path: axePath });
    return page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
    });
  };
  const storm = (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(storm, 'storm topic built');
  const names = { agency: 'QA 132 agency ' + tag, science: 'QA 132 science ' + tag };

  // 1. First video: step 2 shows the register, nothing to set up; selecting the topic freezes it.
  const first = (await createProject(conn, { title: 'QA 132 first ' + tag })).project;
  const step2 = (id) => browserOrigin + '/admin/projects/' + id + '/studio/news-sources';
  const view = page.locator('.project-sources');
  await page.goto(step2(first.id));
  await page.locator('.project-sources[data-register-sources="2"]').waitFor();
  await view.getByText('2 active sources in the shared register – nothing to set up for this video.').waitFor();
  await view.getByText('fixed together with the topic snapshot when you select a topic', { exact: false }).waitFor();
  assert.equal((await call('PUT', '/api/v1/projects/' + first.id + '/topic', { topicKey: storm.key })).status, 200);
  await page.reload();
  await page.locator('.project-sources[data-frozen-version="1"]').waitFor();
  const frozenText = await view.locator('[data-frozen="true"]').innerText();
  assert.match(frozenText, /Fixed with topic snapshot v1/);
  for (const n of Object.values(names)) assert.ok(frozenText.includes(n), n);
  await view.getByText('The shared register is unchanged since this snapshot.').waitFor();
  assert.deepEqual(await axeCheck(), []);
  await page.screenshot({ path: resolve(out, 'step2-frozen-1280.png'), fullPage: true });
  checks.push('first video: step 2 shows 2 active shared sources and "nothing to set up"; selecting the topic freezes both with topic snapshot v1; 0 serious or critical axe violations');

  // 2. A deliberate global change in step 2: deactivate the science source.
  const card = page.locator('li.source-card', { hasText: names.science });
  await card.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await card.getByText('Deactivated.').waitFor();
  await page.locator('.project-sources[data-register-changes="1"]').waitFor();
  await view.locator('[data-change="removed"]').getByText(names.science + ': deactivated or removed since v1').waitFor();
  assert.ok((await view.locator('[data-frozen="true"]').innerText()).includes(names.science), 'the snapshot keeps its sources');
  const revs = await sourceRevisions(conn, sources.science.id);
  assert.deepEqual(revs.map((r) => r.revision + ':' + r.change), ['2:changed', '1:created']);
  assert.equal(revs[0].config.active, false);
  await page.screenshot({ path: resolve(out, 'step2-changed-1280.png'), fullPage: true });
  checks.push('deactivating a source in the shared register (step 2) is configuration revision 2; the first video lists it as "deactivated or removed since v1" while its snapshot keeps both sources');

  // 3. Second video: no set-up; its snapshot freezes the register as it is now.
  const second = (await createProject(conn, { title: 'QA 132 second ' + tag })).project;
  await page.goto(step2(second.id));
  await page.locator('.project-sources[data-register-sources="1"]').waitFor();
  await view.getByText('1 active source in the shared register – nothing to set up for this video.').waitFor();
  assert.equal((await call('PUT', '/api/v1/projects/' + second.id + '/topic', { topicKey: storm.key })).status, 200);
  const two = (await call('GET', '/api/v1/projects/' + second.id + '/sources')).body;
  assert.equal(two.frozen.snapshotVersion, 1);
  assert.deepEqual(two.frozen.sources.map((s) => s.name), [names.agency]);
  assert.deepEqual(two.changes, []);
  const one = (await call('GET', '/api/v1/projects/' + first.id + '/sources')).body;
  assert.deepEqual(one.frozen.sources.map((s) => s.name).sort(), Object.values(names).sort());
  assert.notEqual(one.frozen.hash, two.frozen.hash);
  checks.push('acceptance: a second video needs no source set-up – step 2 already shows the shared register (1 active source) and its snapshot freezes it; the first video keeps both frozen sources (different register hashes)');

  // 4. Guards; append-only.
  const api = '/api/v1/projects/' + first.id + '/sources';
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/sources')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/sources')).status, 404);
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('POST', api, {})).status, 405);
  await assert.rejects(conn.pool.query('DELETE FROM topic_snapshot_sources WHERE project_id = $1', [first.id]), /append-only/);
  await assert.rejects(conn.pool.query('UPDATE news_source_revisions SET change = $2 WHERE source_id = $1', [sources.science.id, 'created']), /append-only/);
  checks.push('guards: bad query or id 400, unknown project 404, anonymous 401, POST 405; frozen registers and source revisions are append-only');

  await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [sources.agency.id]);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('132 source register PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
