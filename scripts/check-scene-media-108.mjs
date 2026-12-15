// Roadmap 108: the scene-specific second media search, end to end in real Chrome. A project gets
// an approved script (the example script: one footage scene, one diagram scene). Before the
// approval step 4 only shows a hint. Scene search version 1 compares the shots each scene needs
// with the project's matching media and searches the gaps against a synthetic provider in this
// process (nothing leaves the machine); step 4 shows coverage, gaps and proposals per scene and
// adds a proposal to the project. "Check scenes again" runs the real route (live providers in
// CI) and creates version 2. A script edit marks the check stale. Guards, lock and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { rankSceneCandidates, scenePlan } from '../packages/core/dist/scene-media-search.js';
import { applyScriptEdit } from '../packages/core/dist/script-editor.js';
import {
  fetchProviderJson,
  MediaRegistry,
  runPlannedQueries,
} from '../packages/providers/dist/media/index.js';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  openDatabase,
  recordSceneMediaSearch,
  recordScriptApproval,
  saveScriptVersion,
  sceneSearchSource,
  transitionProjectStatus,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-scene-media-108-qa');
mkdirSync(out, { recursive: true });
const port = 3208;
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
  throw new Error('108 runs only against the disposable bda_test database with synthetic credentials');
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
const tag = Date.now().toString(36);
const example = JSON.parse(readFileSync(resolve(repo, 'docs/editorial/script.v1.example.json'), 'utf8'));
const SNAP_HASH = 'e'.repeat(64);

/** Synthetic provider (injected fetch): two clips of the motif and one low-resolution photo. */
function syntheticRegistry() {
  const host = 'archive.qa-108.example';
  const item = (n, kind, w, h, title) => ({
    provider: 'qa_archive', providerAssetId: tag + '-' + n, kind, title, description: null,
    creator: 'Synthetic archive', originUrl: `https://${host}/item/${n}`, publishedAt: null,
    width: w, height: h, durationMs: kind === 'video' ? 9000 : null,
    preview: { url: `https://${host}/thumb/${n}.jpg`, width: 320, height: 180 }, tags: [],
  });
  const all = {
    loop: item('loop', 'video', 1920, 1080, `Satellite loop of a storm in rapid intensification ${tag}`),
    still: item('still', 'image', 1280, 720, `Satellite image of the storm eye ${tag}`),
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
  const fetchImpl = async () =>
    new Response(JSON.stringify({ ids: ['loop', 'still', 'old'] }), { headers: { 'content-type': 'application/json' } });
  return new MediaRegistry([adapter], { env: {}, fetchImpl });
}

async function scriptedProject(title) {
  const { project } = await createProject(conn, { title });
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), SNAP_HASH],
  );
  let doc = { ...structuredClone(example), projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH } };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: null, origin: 'manual' });
  for (const s of doc.sections) doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' });
  return { project, doc };
}

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  // 1. A project with the example script (sections approved, script version 2 not yet approved).
  let { project, doc } = await scriptedProject('QA 108 Scenes ' + tag);
  const { project: noScript } = await createProject(conn, { title: 'QA 108 No script ' + tag });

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
  const api = '/api/v1/projects/' + project.id + '/scene-media';
  const panel = page.locator('.scene-media');

  // 2. Without an approved script: hint, no button, 409.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  await panel.getByRole('heading', { name: 'Media per scene', level: 3 }).waitFor();
  await panel.getByText('Approve the script in step 5 to check which scenes still need footage.').waitFor();
  assert.equal(await panel.getByRole('button', { name: /Check scenes/ }).count(), 0);
  const early = await call('POST', api, {});
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'script_not_approved');
  checks.push('without an approved script step 4 shows the hint to approve it in step 5 and no search button; POST is refused (409 script_not_approved)');

  // 3. Approve; one matching clip is already approved for the project (rights still pending).
  await recordScriptApproval(conn, project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  const mine = await createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-mine', kind: 'video', title: `Storm rapid intensification satellite ${tag}`,
    originUrl: 'https://archive.qa-108.example/item/mine', creator: 'Synthetic archive', mimeType: 'video/mp4',
    fileSha256: null, sizeBytes: null, durationMs: 9000, width: 1920, height: 1080,
  });
  await decideProjectMedia(conn, project.id, { assetIds: [mine.id], decision: 'approved', note: null });
  const still = await createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-still', kind: 'image', title: `Satellite image of the storm eye ${tag}`,
    originUrl: 'https://archive.qa-108.example/item/still', creator: 'Synthetic archive', mimeType: 'image/jpeg',
    fileSha256: null, sizeBytes: null, durationMs: null, width: 1280, height: 720,
  });
  const source = await sceneSearchSource(conn, project.id);
  const plan = scenePlan(source);
  const hook = plan.needs.find((n) => n.segmentId === 'g-hook-1');
  assert.equal(hook.shotsNeeded, 2);
  assert.deepEqual(hook.matchingAssetIds, [mine.id]);
  assert.equal(hook.gap, 1, 'the matching project clip covers one shot; rights are shown separately');
  assert.equal(plan.needs.find((n) => n.segmentId === 'g-science-1').skipped, 'generated');
  const { outcomes, hits } = await runPlannedQueries(syntheticRegistry(), plan.queries, 8);
  const approvedKeys = new Set(source.assets.map((a) => a.provider + '\u0000' + a.providerAssetId));
  await recordSceneMediaSearch(conn, project.id, { plan, outcomes, proposals: rankSceneCandidates(plan, hits, source.topic, approvedKeys) });
  checks.push(`scene plan for approved script v2: g-hook-1 needs 2 shots (8.1 s, calm), 1 matching clip in the project without project rights yet, gap 1; the diagram scene is built by the renderer; ${plan.queries.length} scene queries (${plan.queries.map((q) => q.text).join(' | ')})`);

  // 4. Step 4 shows version 1: coverage, gap and ranked proposals per scene.
  await page.reload();
  await page.locator('.scene-media[data-scene-search-version="1"]').waitFor();
  assert.match(await panel.locator('[data-scene-summary]').innerText(), /Scene search version 1 for script v2: 1 scene needs footage or stills, 1 with a gap · 1 built by the renderer/);
  const scene = panel.locator('[data-scene="g-hook-1"]');
  assert.equal(await scene.getAttribute('data-gap'), '1');
  assert.equal(await panel.locator('[data-scene="g-science-1"]').count(), 0);
  assert.match(await scene.innerText(), /8\.1 s · needs 2 shots · 1 matching in the project \(0 with project rights\)/);
  await scene.locator('[data-coverage="gap"]').getByText('Gap: 1 more shot').waitFor();
  const cards = scene.locator('[data-proposal]');
  assert.equal(await cards.count(), 3);
  assert.equal(await cards.first().getAttribute('data-proposal'), 'qa_archive:' + tag + '-loop');
  assert.match(await cards.first().innerText(), /Video · qa_archive · 1920×1080/);
  assert.match(await cards.first().innerText(), /Fit \d+\/100: .*matches the motif.*Full HD, landscape.*moving footage/);
  assert.equal(await scene.locator(`[data-proposal="qa_archive:${tag}-mine"]`).count(), 0, 'project media are not proposed again');
  const stillCard = scene.locator(`[data-proposal="qa_archive:${tag}-still"]`);
  await stillCard.locator('[data-library="true"]').waitFor();
  assert.match(await scene.locator(`[data-proposal="qa_archive:${tag}-old"]`).innerText(), /low resolution, portrait/);
  checks.push('step 4 shows version 1 per scene: duration, shots needed, matching media with and without project rights, the gap badge, three proposals ranked with reasons (the 1080p clip first, the project clip not proposed again), the library item marked');

  // 5. Add the library proposal to the project.
  await stillCard.getByRole('button', { name: /^Add to project:/ }).click();
  await panel.getByRole('status').filter({ hasText: 'is in the library and approved for this project.' }).waitFor();
  const decided = await conn.pool.query('SELECT decision FROM project_media WHERE project_id = $1 AND asset_id = $2', [project.id, still.id]);
  assert.equal(decided.rows[0]?.decision, 'approved');
  await page.screenshot({ path: resolve(out, 'scene-media.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push('"Add to project" approves the proposal for the project; 0 serious or critical axe violations');

  // 6. "Check scenes again" runs the real route and creates version 2 (the gap is closed now).
  await panel.getByRole('button', { name: 'Check scenes again' }).click();
  await page.locator('.scene-media[data-scene-search-version="2"]').waitFor({ timeout: 200_000 });
  const v2 = await call('GET', api);
  assert.equal(v2.body.run.version, 2);
  assert.deepEqual(v2.body.versions.map((v) => v.version), [2, 1]);
  const hook2 = v2.body.scenes.find((s) => s.segmentId === 'g-hook-1');
  assert.equal(hook2.matchingAssetIds.length, 2);
  assert.equal(hook2.gap, 0);
  await panel.locator('[data-scene="g-hook-1"] [data-coverage="covered"]').getByText('Covered').waitFor();
  const v1 = await call('GET', api + '?version=1');
  assert.equal(v1.body.scenes.find((s) => s.segmentId === 'g-hook-1').proposals.length, 3, 'version 1 stays unchanged');
  checks.push('"Check scenes again" creates version 2: with the added still the scene has 2 matching media and is covered (no search needed); version 1 stays readable');

  // 6b. A second project with an approved script and no media: the first check searches the live providers.
  const live = await scriptedProject('QA 108 Live ' + tag);
  await recordScriptApproval(conn, live.project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  await page.goto(browserOrigin + '/admin/projects/' + live.project.id + '/studio/media-library');
  await panel.getByRole('button', { name: 'Check scenes and search for gaps' }).click();
  await page.locator('.scene-media[data-scene-search-version="1"]').waitFor({ timeout: 200_000 });
  const liveRun = await call('GET', '/api/v1/projects/' + live.project.id + '/scene-media');
  const liveHook = liveRun.body.scenes.find((s) => s.segmentId === 'g-hook-1');
  assert.equal(liveHook.gap, 2);
  assert.ok(liveRun.body.run.queries.length >= 1);
  const providerStates = liveRun.body.run.outcomes.flatMap((o) => o.providers.map((p) => p.provider + ':' + p.status));
  assert.ok(providerStates.length, 'the live search asked the providers');
  checks.push(`the first check of a project without media searches the real providers (g-hook-1 gap 2, ${liveRun.body.run.queries.length} queries, ${liveHook.proposals.length} proposals; outcomes ${[...new Set(providerStates)].join(', ')})`);
  // 7. A script edit makes the check stale; the unapproved new version is refused.
  doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-hook' });
  doc = applyScriptEdit(doc, { op: 'edit_segment', segmentId: 'g-hook-1', text: 'Within one day, the strongest winds of the storm rose by more than one hundred kilometres per hour.' });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 2, origin: 'edited' });
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  await panel.getByText('The approved script changed since this check. Check the scenes again.').waitFor();
  await panel.getByText('Approve the script in step 5 to check which scenes still need footage.').waitFor();
  const stale = await call('POST', api, {});
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'script_not_approved');
  checks.push('a new script version marks the check stale in step 4 and the search is refused until it is approved (409 script_not_approved)');

  // 8. Guards.
  const none = await call('POST', '/api/v1/projects/' + noScript.id + '/scene-media', {});
  assert.equal(none.status, 409);
  assert.equal(none.body.error.code, 'script_not_approved');
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?version=0')).status, 400);
  assert.equal((await call('GET', api + '?page=2')).status, 400);
  assert.equal((await call('GET', api + '?version=99')).status, 404);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/scene-media')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/scene-media')).status, 404);
  assert.equal((await call('POST', api, { text: 'storm' })).status, 400);
  const cross = await fetch(origin + api, {
    method: 'POST',
    headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  checks.push('guards: no script 409, anonymous 401, bad version or parameter 400, unknown version 404, bad id 400, unknown project 404, non-empty body 400, cross-site 403, DELETE 405');

  // 9. Append-only and locked in review.
  await assert.rejects(conn.pool.query('DELETE FROM scene_media_searches WHERE project_id = $1', [project.id]), /append-only/);
  await assert.rejects(conn.pool.query('UPDATE scene_media_proposals SET score = 0'), /append-only/);
  doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: 's-hook' });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 3, origin: 'edited' });
  await recordScriptApproval(conn, project.id, { scriptVersion: 4, decision: 'approved', blockers: [] });
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, {});
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  checks.push('scene searches and proposals are append-only; in review a new check is refused (409 media_locked)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('108 scene media PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
