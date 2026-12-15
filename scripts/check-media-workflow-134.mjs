// Roadmap 134: MediaWorkflow orchestration, end to end against the production build in Chrome.
// Media providers are switched off by configuration, so nothing leaves the machine: searches
// still run and are recorded with their provider outcomes.
// 1. Topic selected: only the first media search is due; step 4 runs it; running again does
//    nothing (no loop). 2. Approved script: scene search and then preselection run in one go,
//    nothing else; again nothing. 3. A newly approved medium triggers only the preselection.
// 4. A new topic snapshot triggers only the first search; the approved script is never touched.
// 5. A failing job is recorded and not retried for the same input. Guards, axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { applyScriptEdit } from '../packages/core/dist/script-editor.js';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  openDatabase,
  recordScriptApproval,
  saveScriptVersion,
  transitionProjectStatus,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-workflow-134-qa');
mkdirSync(out, { recursive: true });
const port = 3234;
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
  throw new Error('134 runs only against the disposable bda_test database with synthetic credentials');
}

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  // Providers off: no network, no cost; searches record "disabled" outcomes.
  env: { ...process.env, NODE_ENV: 'production', BDA_MEDIA_PROVIDERS_DISABLED: 'nasa_images,wikimedia_commons' },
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
const brief = {
  topic: { key: 'k', title: 'Typhoon Kestrel nears Luzon', category: 'weather', categoryLabel: 'Extreme weather', places: ['Luzon'], point: null, score: 80, recommendation: 'go' },
  chronology: [{ at: '2026-05-01T00:00:00Z', kind: 'report', text: 'x', source: null, url: null }],
  visualIdeas: [{ type: 'footage', idea: 'Satellite loop of the typhoon', claimId: null }],
  facts: [], uncertainties: [],
};

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const { project } = await createProject(conn, { title: 'QA 134 Media workflow ' + tag });
  const topicKey = 'c-' + randomUUID();
  await conn.pool.query(
    "UPDATE video_projects SET topic_key = $2, topic_label = 'Typhoon Kestrel', topic_selected_at = now() WHERE id = $1::uuid",
    [project.id, topicKey],
  );
  const snapshot = (version, hash) => conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6)`,
    [project.id, version, topicKey, version === 1 ? 'selected' : 'accepted_updates', JSON.stringify({ brief }), hash],
  );
  await snapshot(1, '7'.repeat(64));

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
    return { status: res.status, body: json, text };
  };
  const api = '/api/v1/projects/' + project.id + '/media-workflow';
  const stateOf = (body) => Object.fromEntries(body.stages.map((s) => [s.stage, s.state]));
  const panel = page.locator('.media-workflow');
  const stage = (s) => panel.locator(`[data-stage="${s}"]`);
  const runButton = panel.getByRole('button', { name: /^Run due media jobs/ });

  // 1. Topic selected: only the first search is due. Step 4 searches once by itself on the
  //    first visit (107); the workflow panel follows it and nothing is due afterwards.
  const before = (await call('GET', api)).body;
  assert.deepEqual(before.jobs, ['initial_search']);
  assert.equal(stateOf(before).script, 'manual');
  assert.equal(stateOf(before).scene_search, 'waiting');
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  await panel.getByRole('heading', { name: 'Media workflow', level: 3 }).waitFor();
  await page.locator('.media-workflow [data-stage="initial_search"][data-stage-state="done"]').waitFor();
  await page.locator('.media-workflow[data-workflow-jobs="0"]').waitFor();
  assert.equal(await stage('script').getAttribute('data-stage-state'), 'manual');
  assert.equal(await runButton.isDisabled(), true);
  const again = await call('POST', api, {});
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.body.ran, []);
  const searches = await conn.pool.query('SELECT count(*)::integer AS n FROM media_search_runs WHERE project_id = $1::uuid', [project.id]);
  assert.equal(searches.rows[0].n, 1);
  checks.push('topic selected: only the first media search was due; the first visit of step 4 ran it once (107), the workflow panel followed (done, 0 due); running the workflow again: nothing (200, ran []), still one search version');

  // 2. Approved script: scene search, then preselection, in one run; again nothing.
  let doc = { ...structuredClone(example), projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: '7'.repeat(64) } };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: null, origin: 'manual' });
  for (const s of doc.sections) doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' });
  let wf = (await call('GET', api)).body;
  assert.deepEqual(wf.jobs, []);
  assert.equal(stateOf(wf).script, 'manual');
  await recordScriptApproval(conn, project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  const asset = (n, title) => createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-' + n, kind: 'video', title,
    originUrl: 'https://archive.qa-134.example/item/' + n, creator: 'Synthetic archive',
    mimeType: 'video/mp4', fileSha256: null, sizeBytes: null, durationMs: 12_000, width: 1920, height: 1080,
  });
  const a = await asset('a', `Storm rapid intensification satellite loop ${tag}`);
  await decideProjectMedia(conn, project.id, { assetIds: [a.id], decision: 'approved', note: null });
  wf = (await call('GET', api)).body;
  assert.deepEqual(wf.jobs, ['scene_search']);
  assert.equal(stateOf(wf).initial_pick, 'done');
  await page.reload();
  await runButton.click();
  await panel.getByText(/^Ran: Scene search \(for the approved script\) \(created\), Preselection per scene \(created\)\.$/).waitFor();
  wf = (await call('GET', api)).body;
  assert.ok(Object.values(stateOf(wf)).every((s) => s === 'done'), JSON.stringify(stateOf(wf)));
  assert.deepEqual((await call('POST', api, {})).body.ran, []);
  const selection = (await call('GET', '/api/v1/projects/' + project.id + '/media-selection')).body;
  assert.equal(selection.run.version, 1);
  assert.equal(selection.run.origin, 'auto');
  checks.push('script approved and one medium picked: scene search and preselection ran in that order in one run (selection version 1); every stage done; again nothing due');

  // 3. A newly approved medium: only the preselection is due.
  const b = await asset('b', `Satellite storm intensification clip ${tag}`);
  await decideProjectMedia(conn, project.id, { assetIds: [b.id], decision: 'approved', note: null });
  wf = (await call('GET', api)).body;
  assert.deepEqual(wf.jobs, ['preselection']);
  assert.equal(stateOf(wf).script, 'done');
  const pre = await call('POST', api, {});
  assert.deepEqual(pre.body.ran.map((r) => r.job), ['preselection']);
  assert.deepEqual((await call('POST', api, {})).body.ran, []);
  checks.push(`new project medium: only the preselection ran (${pre.body.ran[0].outcome}); script, searches untouched; again nothing due`);

  // 4. New research (snapshot v2): only the first search; the approved script stays approved.
  await snapshot(2, '8'.repeat(64));
  wf = (await call('GET', api)).body;
  assert.deepEqual(wf.jobs, ['initial_search']);
  assert.equal(stateOf(wf).script, 'done');
  assert.equal(stateOf(wf).scene_search, 'done');
  const s2 = await call('POST', api, {});
  assert.deepEqual(s2.body.ran.map((r) => r.job), ['initial_search']);
  const scriptAfter = (await call('GET', '/api/v1/projects/' + project.id + '/script')).body;
  assert.equal(scriptAfter.latest.version, 2);
  assert.equal(scriptAfter.versions.length, 2);
  assert.equal(stateOf(s2.body).script, 'done');
  checks.push('new topic snapshot: only the first search ran again; the script is never regenerated by the media workflow (still version 2, approved)');

  // 5. A failing job is recorded once and not retried for the same input.
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 3, $2, 'accepted_updates', $3::jsonb, $4)`,
    // A brief that yields no search terms (a vague title, no place, no visual ideas).
    [project.id, topicKey, JSON.stringify({ brief: { ...brief, topic: { ...brief.topic, title: 'Update', categoryLabel: null, places: [] }, chronology: [], visualIdeas: [] } }), '5'.repeat(64)],
  );
  const failing = await call('POST', api, {});
  assert.deepEqual(failing.body.ran.map((r) => [r.job, r.outcome]), [['initial_search', 'failed']]);
  assert.match(failing.body.ran[0].detail, /^NoSearchQueries: /);
  assert.equal(stateOf(failing.body).initial_search, 'attempted');
  assert.deepEqual((await call('POST', api, {})).body.ran, []);
  await page.reload();
  await panel.getByText('Job log (').click();
  await panel.locator('[data-run-outcome="failed"]').first().waitFor();
  checks.push('a snapshot without search terms fails once, is logged ("failed", NoSearchQueries) and is not retried for the same snapshot; again nothing due');

  await panel.screenshot({ path: resolve(out, 'media-workflow-1280.png') });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  checks.push('0 serious axe violations (WCAG 2.1 AA) in step 4 with the workflow panel');

  // 6. Guards.
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('POST', api, { run: 'all' })).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/media-workflow')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/' + randomUUID() + '/media-workflow')).status, 404);
  assert.equal((await call('DELETE', api, undefined, { origin })).status, 405);
  const cross = await fetch(origin + api, { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(cross.status, 403);
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, {});
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  assert.deepEqual((await call('GET', api)).body.jobs, []);
  checks.push('anonymous 401, bad query/body/id 400, unknown project 404, DELETE 405, cross-site 403; in review: 409 media_locked and no job due');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('134 media workflow PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
