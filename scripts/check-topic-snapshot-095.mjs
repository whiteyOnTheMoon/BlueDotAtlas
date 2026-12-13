// Roadmap 095: topic snapshots, end to end against the production build.
// 1. Selecting a topic in studio step 3 freezes snapshot v1 (brief, claims, reports).
// 2. Later news (a new report, a changed figure) are listed as changes; v1 stays identical
//    (same content hash and content) — an existing script stays reproducible.
// 3. "Accept updates" freezes v2; v1 remains readable; nothing to accept → no new version.
// 4. In review the snapshot is locked (button disabled, API 409); guards and axe WCAG 2.1 AA.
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
const out = resolve(repo, '.tmp-topic-snapshot-095-qa');
mkdirSync(out, { recursive: true });
const port = 3195;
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
  throw new Error('095 runs only against the disposable bda_test database with synthetic credentials');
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
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 095 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 095 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-095/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 095 snapshot check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-095', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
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
  await ingest('agency', [['https://agency.example.org/wren-', 'Hurricane Wren strengthens near Belize', 'Hurricane hunters measured a central pressure of 955 hPa.', 40]]);
  await ingest('science', [['https://science.example.org/wren-', 'Satellites track Hurricane Wren over Belize', 'Satellite data show warm water fuelling the storm.', 30]]);
  await rebuildTopicClusters(conn);
  const { project } = await createProject(conn, { title: 'QA 095 Snapshot ' + tag });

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
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const findStorm = async () => (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  const storm = await findStorm();
  assert.ok(storm, 'storm topic built');
  const claim = await call('POST', '/api/v1/claims', { topicKey: storm.key, statement: 'Synthetic: central pressure fell to 955 hPa.', kind: 'measurement', value: 955, unit: 'hPa', observedAt: hoursAgo(41) });
  assert.equal(claim.status, 201, claim.text);
  await call('POST', '/api/v1/claims/' + claim.body.id + '/evidence', { kind: 'primary', url: 'https://data.example.org/' + tag, publisher: 'Example Hurricane Center', locator: 'Advisory 5, table' });
  assert.equal((await call('PATCH', '/api/v1/claims/' + claim.body.id, { status: 'supported', confidence: 'high' })).status, 200);

  // 1. Select in the UI → snapshot v1.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/discover-topics');
  const card = page.locator(`[data-topic-key="${storm.key}"]`);
  for (let i = 0; i < 10 && (await card.count()) === 0; i++) {
    await page.getByRole('heading', { name: 'Topic suggestions', level: 3 }).waitFor();
    if ((await card.count()) === 0) await page.getByRole('button', { name: /^Show more topics/ }).click();
  }
  await card.getByRole('button', { name: /^Select Topic/ }).click();
  await page.locator('[data-snapshot-version="1"]').waitFor();
  await page.getByText('No changes in the news since this snapshot.').waitFor();
  const v1 = (await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/1')).body;
  assert.equal(v1.reason, 'selected');
  assert.equal(v1.content.schema, 'topic-snapshot.v1');
  assert.equal(v1.content.reports.length, 2);
  assert.equal(v1.content.claims[0].value, 955);
  assert.ok(v1.content.brief.facts.some((f) => f.figure === '955 hPa'));
  checks.push(`"Select Topic" froze snapshot v1 (topic-snapshot.v1: ${v1.content.reports.length} reports, ${v1.content.claims.length} claim, brief with ${v1.content.brief.facts.length} fact, hash ${v1.contentHash.slice(0, 12)}…)`);

  // 2. Later news.
  await ingest('local', [['https://belize.example.org/wren-', 'Hurricane Wren makes landfall in Belize', 'Hurricane Wren hit the coast of Belize.', 2]]);
  await rebuildTopicClusters(conn);
  assert.equal((await findStorm()).key, storm.key, 'cluster key stable across rebuilds');
  const patched = await call('PATCH', '/api/v1/claims/' + claim.body.id, { value: 948 });
  assert.equal(patched.status, 200, patched.text);
  await page.reload();
  const changes = page.locator('[data-snapshot-changes]');
  await changes.waitFor();
  const changeText = await page.locator('.discover-snapshot ul').innerText();
  assert.match(changeText, /New report: “Hurricane Wren makes landfall in Belize/);
  assert.match(changeText, /figure 955 hPa → 948 hPa/);
  const v1again = (await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/1')).body;
  assert.equal(v1again.contentHash, v1.contentHash);
  assert.deepEqual(v1again.content, v1.content);
  await page.locator('.discover-selection').scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(out, 'snapshot-changes-1280.png') });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  checks.push('later news (new report, figure 955 → 948 hPa) listed as ' + (await changes.getAttribute('data-snapshot-changes')) + ' changes; v1 unchanged (same hash and content); 0 serious axe violations');

  // 3. Accept updates.
  await page.getByRole('button', { name: 'Accept updates as snapshot v2' }).click();
  await page.getByText('Updates accepted as snapshot version 2.').waitFor();
  await page.locator('[data-snapshot-version="2"]').waitFor();
  const v2 = (await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/2')).body;
  assert.equal(v2.reason, 'accepted_updates');
  assert.equal(v2.content.reports.length, 3);
  assert.notEqual(v2.contentHash, v1.contentHash);
  assert.equal((await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/1')).body.contentHash, v1.contentHash);
  const again = await call('POST', '/api/v1/projects/' + project.id + '/topic/snapshots', {});
  assert.equal(again.status, 200);
  assert.equal(again.body.created, false);
  assert.deepEqual(again.body.versions.map((v) => v.version), [2, 1]);
  checks.push('"Accept updates" froze v2 (3 reports, new hash); v1 still readable with its original hash; accepting again without changes creates no version (200)');

  // 4. Locked in review, guards.
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', '/api/v1/projects/' + project.id + '/topic/snapshots', {});
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'topic_locked');
  assert.equal((await fetch(origin + '/api/v1/projects/' + project.id + '/topic/snapshots')).status, 401);
  const other = (await createProject(conn, { title: 'QA 095 guard ' + tag })).project;
  assert.equal((await call('POST', '/api/v1/projects/' + other.id + '/topic/snapshots', {})).body.error.code, 'no_topic');
  assert.deepEqual((await call('GET', '/api/v1/projects/' + other.id + '/topic/snapshots')).body.versions, []);
  assert.equal((await call('POST', '/api/v1/projects/' + project.id + '/topic/snapshots', { x: 1 })).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/0')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/9')).status, 404);
  assert.equal((await call('DELETE', '/api/v1/projects/' + project.id + '/topic/snapshots/1', undefined, { origin })).status, 405);
  const cross = await fetch(origin + '/api/v1/projects/' + project.id + '/topic/snapshots', { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(cross.status, 403);
  checks.push('in review: accept refused 409 topic_locked; anonymous 401, no topic 409 no_topic, bad body/version 400, unknown version 404, DELETE 405 (append-only), cross-site 403');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('095 topic snapshots PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
