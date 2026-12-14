// Roadmap 107: the first media search from the topic, end to end in real Chrome. A topic is
// built from synthetic news and selected for a project (snapshot v1). Search version 1 is
// planned from the snapshot and run against a synthetic provider in this process (nothing
// leaves the machine); step 4 shows the search terms, ranked suggestions with reasons, the
// library mark, and adds a suggestion to the project. "Search again" and the automatic first
// search run the real route (live providers in CI; a blocked network shows provider errors) and
// always create the next version. Guards, lock in review and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { initialSearchPlan } from '../packages/core/dist/media-initial-search.js';
import {
  fetchProviderJson,
  MediaRegistry,
  runInitialSearch,
} from '../packages/providers/dist/media/index.js';
import {
  claimDueSource,
  completeSourceFetch,
  createMediaAsset,
  createProject,
  createSource,
  initialSearchSource,
  listTopicClusters,
  openDatabase,
  rebuildTopicClusters,
  recordMediaSearchRun,
  selectProjectTopic,
  transitionProjectStatus,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-suggestions-107-qa');
mkdirSync(out, { recursive: true });
const port = 3207;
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
  throw new Error('107 runs only against the disposable bda_test database with synthetic credentials');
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
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const key = (s) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const tag = Date.now().toString(36);

/**
 * Synthetic provider (injected fetch). Titles use the plan's own name, event and place: in a
 * shared CI database the synthetic storm can join an older topic with another place.
 */
function syntheticRegistry(plan) {
  const name = plan.keywords[0];
  const place = plan.place;
  const placeRe = new RegExp(place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const host = 'archive.qa-107.example';
  const item = (n, kind, w, h, title) => ({
    provider: 'qa_archive', providerAssetId: tag + '-' + n, kind, title, description: null,
    creator: 'Synthetic archive', originUrl: `https://${host}/item/${n}`, publishedAt: new Date().toISOString(),
    width: w, height: h, durationMs: kind === 'video' ? 8000 : null,
    preview: { url: `https://${host}/thumb/${n}.jpg`, width: 320, height: 180 }, tags: [],
  });
  const all = {
    loop: item('loop', 'video', 1920, 1080, `${name} ${plan.event} over ${place} from orbit ${tag}`),
    coast: item('coast', 'image', 1280, 720, `${place} coast before the storm ${tag}`),
    old: item('old', 'image', 400, 600, `Old storm photo ${tag}`),
  };
  const adapter = {
    id: 'qa_archive', name: 'QA archive', kinds: ['image', 'video'], optional: false, hosts: [host],
    keyVariable: null, termsUrl: `https://${host}/terms`, termsSummary: 'Synthetic.', termsCheckedOn: '2026-12-14',
    async search(q, ctx) {
      const data = await fetchProviderJson('qa_archive', `https://${host}/s?q=${encodeURIComponent(q.text)}`, ctx, { hosts: [host] });
      return { provider: 'qa_archive', candidates: data.ids.map((id) => all[id]), page: q.page, perPage: q.perPage, total: data.ids.length, hasMore: false };
    },
    async details() { throw new Error('unused'); },
  };
  const fetchImpl = async (u) => {
    const q = new URL(u).searchParams.get('q') ?? '';
    const ids = /satellite|space/i.test(q) ? ['loop'] : placeRe.test(q) ? ['loop', 'coast'] : ['loop', 'old'];
    return new Response(JSON.stringify({ ids }), { headers: { 'content-type': 'application/json' } });
  };
  return new MediaRegistry([adapter], { env: {}, fetchImpl });
}

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  // 1. A synthetic topic, selected for two projects (snapshot v1 each).
  await conn.pool.query('UPDATE news_sources SET active = false');
  const source = await createSource(conn, {
    name: 'QA 107 ' + tag, kind: 'rss', baseUrl: 'https://feeds.example.org/qa-107/' + tag + '.xml',
    fetchIntervalMinutes: 15, active: true, usageTerms: 'Synthetic QA source for the 107 check.',
  });
  const claim = await claimDueSource(conn, 30_000);
  assert.equal(claim?.sourceId, source.id);
  await completeSourceFetch(conn, claim, {
    worker: 'qa-107', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
    entries: [{
      dedupeKey: key(tag + 'a'), url: 'https://feeds.example.org/qa-107/' + tag + '/a',
      title: 'Hurricane Ysolde nears Jamaica [' + tag + ']', summary: 'Hurricane Ysolde strengthened near Jamaica.',
      author: null, publishedAt: hoursAgo(20), credit: null,
    }],
  });
  await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
  await rebuildTopicClusters(conn);
  const topic = (await listTopicClusters(conn, { limit: 200 })).find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(topic, 'topic built');
  const { project } = await createProject(conn, { title: 'QA 107 Suggestions ' + tag });
  const { project: auto } = await createProject(conn, { title: 'QA 107 Auto ' + tag });
  const { project: none } = await createProject(conn, { title: 'QA 107 No topic ' + tag });
  await selectProjectTopic(conn, project.id, topic.key);
  await selectProjectTopic(conn, auto.id, topic.key);

  // 2. Search version 1 against the synthetic provider; one result is already in the library.
  const plan = initialSearchPlan(await initialSearchSource(conn, project.id));
  assert.ok(plan.place, 'the topic has a place');
  assert.equal(plan.event, 'hurricane');
  assert.ok(plan.keywords.length, 'the topic has keywords');
  await recordMediaSearchRun(conn, project.id, { plan, ...(await runInitialSearch(syntheticRegistry(plan), plan)) });
  const coast = await createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-coast', kind: 'image', title: `${plan.place} coast ${tag}`,
    originUrl: 'https://archive.qa-107.example/item/coast', creator: 'Synthetic archive', mimeType: 'image/jpeg',
    fileSha256: null, sizeBytes: null, durationMs: null, width: 1280, height: 720,
  });
  checks.push(`plan from snapshot v1: place ${plan.place}, event ${plan.event}, ${plan.queries.length} queries (${plan.queries.map((q) => q.text).join(' | ')}); version 1 ranked against a synthetic provider`);

  browser = await chromium.launch({ headless: true, ...(process.env.CI ? { channel: 'chrome' } : {}) });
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
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    return { status: res.status, body: json };
  };

  // 3. Step 4 shows version 1: terms, ranked suggestions with reasons, library mark.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  const panel = page.locator('.media-suggestions');
  await panel.getByRole('heading', { name: 'Suggestions from the topic', level: 3 }).waitFor();
  await page.locator('.media-suggestions[data-search-version="1"]').waitFor();
  const terms = await panel.getByRole('list', { name: 'Search terms' }).locator('li').allInnerTexts();
  assert.deepEqual(terms, plan.queries.map((q) => q.text));
  assert.match(await panel.innerText(), new RegExp(`Search version 1 from topic snapshot v1 · place: ${plan.place} · event: hurricane · time: \\d{4}`));
  const cards = panel.locator('[data-suggestion]');
  assert.equal(await cards.count(), 3);
  const first = cards.first();
  assert.equal(await first.getAttribute('data-suggestion'), 'qa_archive:' + tag + '-loop');
  assert.match(await first.innerText(), /Video · qa_archive · 1920×1080/);
  assert.match(await first.innerText(), /Fit \d+\/100: found by several searches, matches the topic, mentions the place, shows the event type, Full HD, landscape, from the time of the event, moving footage/);
  const coastCard = panel.locator(`[data-suggestion="qa_archive:${tag}-coast"]`);
  assert.equal(await coastCard.getAttribute('data-in-library'), 'true');
  await coastCard.getByText('In library').waitFor();
  assert.match(await panel.locator(`[data-suggestion="qa_archive:${tag}-old"]`).innerText(), /low resolution, portrait/);
  checks.push('step 4 shows version 1 without any script scene: the search terms, place, event and year, three suggestions ranked with their reasons (the 1080p clip of the event first), the library item marked "In library"');

  // 4. Add the library suggestion to the project (approval, 104).
  await coastCard.getByRole('button', { name: /^Add to project:/ }).click();
  await panel.getByRole('status').filter({ hasText: 'is in the library and approved for this project.' }).waitFor();
  await page.locator(`[data-asset="${coast.id}"][data-decision="approved"]`).waitFor();
  const decided = await conn.pool.query('SELECT decision FROM project_media WHERE project_id = $1 AND asset_id = $2', [project.id, coast.id]);
  assert.equal(decided.rows[0]?.decision, 'approved');
  await page.screenshot({ path: resolve(out, 'media-suggestions.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push('"Add to project" approves the suggestion for the project; the gallery tile shows it approved; 0 serious or critical axe violations');

  // 5. "Search again" runs the real route (live providers) and creates version 2.
  await panel.getByRole('button', { name: 'Search again' }).click();
  await page.locator('.media-suggestions[data-search-version="2"]').waitFor({ timeout: 150_000 });
  const v2 = await call('GET', '/api/v1/projects/' + project.id + '/media-suggestions');
  assert.equal(v2.body.run.version, 2);
  assert.deepEqual(v2.body.versions.map((v) => v.version), [2, 1]);
  const providerStates = v2.body.run.outcomes.flatMap((o) => o.providers.map((p) => p.provider + ':' + p.status));
  const v1 = await call('GET', '/api/v1/projects/' + project.id + '/media-suggestions?version=1');
  assert.equal(v1.body.results.length, 3, 'version 1 stays unchanged');
  checks.push(`"Search again" creates version 2 through the real providers (${v2.body.results.length} suggestions; outcomes ${[...new Set(providerStates)].join(', ')}); version 1 stays readable`);

  // 6. The first visit after a topic selection searches by itself.
  await page.goto(browserOrigin + '/admin/projects/' + auto.id + '/studio/media-library');
  await page.locator('.media-suggestions[data-search-version="1"]').waitFor({ timeout: 150_000 });
  const autoRun = await call('GET', '/api/v1/projects/' + auto.id + '/media-suggestions');
  assert.equal(autoRun.body.run.snapshotVersion, 1);
  assert.ok(autoRun.body.run.plan.queries.length >= 3);
  checks.push('a project with a freshly selected topic gets its first search automatically on the first visit of step 4');

  // 7. Without a topic, guards.
  await page.goto(browserOrigin + '/admin/projects/' + none.id + '/studio/media-library');
  await page.locator('.media-suggestions').getByText('Select a topic in step 3 to get media suggestions.').waitFor();
  const api = '/api/v1/projects/' + project.id + '/media-suggestions';
  const noTopic = await call('POST', '/api/v1/projects/' + none.id + '/media-suggestions', {});
  assert.equal(noTopic.status, 409);
  assert.equal(noTopic.body.error.code, 'no_topic');
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?version=0')).status, 400);
  assert.equal((await call('GET', api + '?page=2')).status, 400);
  assert.equal((await call('GET', api + '?version=99')).status, 404);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/media-suggestions')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/media-suggestions')).status, 404);
  assert.equal((await call('POST', api, { text: 'storm' })).status, 400);
  const cross = await fetch(origin + api, {
    method: 'POST',
    headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  checks.push('no topic: hint in step 4 and 409 no_topic; guards: anonymous 401, bad version or parameter 400, unknown version 404, bad id 400, unknown project 404, non-empty body 400, cross-site 403, DELETE 405');

  // 8. Append-only and locked in review.
  await assert.rejects(conn.pool.query('DELETE FROM media_search_runs WHERE project_id = $1', [project.id]), /append-only/);
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, {});
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  checks.push('search versions are append-only; in review a new search is refused (409 media_locked)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('107 media suggestions PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
