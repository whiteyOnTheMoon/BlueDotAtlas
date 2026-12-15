// Roadmap 109: the MediaCoverage report, end to end in real Chrome. A project gets an approved
// script (example script: one footage scene, one diagram scene). Step 4 shows coverage per
// scene; with too little footage the scene is a gap and the render checklist in step 7 names
// it. Matching media with a short clip and the same file twice show quality, length and
// duplicate warnings. A documented fallback lifts the blocker; a withdrawal restores it; a new
// script motif makes the fallback outdated. Guards, append-only, lock and axe WCAG 2.1 AA.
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
const out = resolve(repo, '.tmp-media-coverage-109-qa');
mkdirSync(out, { recursive: true });
const port = 3209;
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
  throw new Error('109 runs only against the disposable bda_test database with synthetic credentials');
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
const SNAP_HASH = 'f'.repeat(64);

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  // 1. A project with the example script; not yet approved.
  const { project } = await createProject(conn, { title: 'QA 109 Coverage ' + tag });
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), SNAP_HASH],
  );
  let doc = { ...structuredClone(example), projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH } };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: null, origin: 'manual' });
  for (const s of doc.sections) doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' });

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
  const api = '/api/v1/projects/' + project.id + '/media-coverage';
  const mediaStep = browserOrigin + '/admin/projects/' + project.id + '/studio/media-library';
  const renderStep = browserOrigin + '/admin/projects/' + project.id + '/studio/video-production';
  const panel = page.locator('.media-coverage');
  const hookScene = panel.locator('[data-coverage-scene="g-hook-1"]');
  const gapBlocker = page.locator('[data-code="media_coverage_gap"]');

  await page.goto(mediaStep);
  await panel.getByRole('heading', { name: 'Media coverage', level: 3 }).waitFor();
  await panel.getByText('The coverage report starts once the script is approved in step 5.').waitFor();
  const early = await call('GET', api);
  assert.equal(early.body.available, false);
  await page.goto(renderStep);
  await page.waitForLoadState('networkidle');
  assert.equal(await gapBlocker.count(), 0);
  checks.push('without an approved script step 4 explains that the coverage report starts after the approval; no coverage blocker in step 7');

  // 2. Approved script, no matching media: gap, warning in step 4 and blocker in step 7.
  await recordScriptApproval(conn, project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  await page.goto(mediaStep);
  await page.locator('.media-coverage[data-coverage-gaps="1"]').waitFor();
  assert.equal(await hookScene.getAttribute('data-status'), 'gap');
  assert.match(await hookScene.innerText(), /Gap: 2 more shots needed/);
  assert.match(await hookScene.innerText(), /8\.1 s · needs 2 shots · 0 matching items filling 0\.0 s/);
  assert.match(await hookScene.innerText(), /Needs 2 shots, 0 matching items in the project/);
  assert.equal(await panel.locator('[data-coverage-scene="g-science-1"]').getAttribute('data-status'), 'generated');
  await panel.getByText('1 scene lacks footage. Add media or document a fallback before rendering.').waitFor();
  await page.goto(renderStep);
  await gapBlocker.filter({ hasText: '1 scene lacks footage and has no documented fallback' }).waitFor();
  checks.push('approved script without matching media: the footage scene shows "Gap: 2 more shots needed" (8.1 s, 2 shots, 0 s filled), the diagram scene "Built by the renderer"; step 7 lists "1 scene lacks footage and has no documented fallback"');

  // 3. Matching media with problems: a 3-second clip and the same file twice (one low-res).
  const sha = 'd'.repeat(56) + tag.padStart(8, '0').slice(-8).replace(/[^0-9a-f]/g, 'a');
  const asset = (n, kind, title, extra = {}) => createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-' + n, kind, title,
    originUrl: 'https://archive.qa-109.example/item/' + n, creator: 'Synthetic archive',
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg', fileSha256: null, sizeBytes: null,
    durationMs: kind === 'video' ? 3000 : null, width: 1920, height: 1080, ...extra,
  });
  const clip = await asset('clip', 'video', `Storm rapid intensification satellite ${tag}`);
  const s1 = await asset('s1', 'image', `Satellite storm intensification still ${tag}`, { fileSha256: sha, width: 800, height: 600 });
  const s2 = await asset('s2', 'image', `Storm intensification satellite photo ${tag}`, { fileSha256: sha });
  await decideProjectMedia(conn, project.id, { assetIds: [clip.id, s1.id, s2.id], decision: 'approved', note: null });
  await page.goto(mediaStep);
  await page.locator('.media-coverage[data-coverage-gaps="0"]').waitFor();
  assert.equal(await hookScene.getAttribute('data-status'), 'covered');
  const text = await hookScene.innerText();
  assert.match(text, /3 matching items filling 19\.0 s/);
  assert.match(text, /1 clip shorter than one shot/);
  assert.match(text, /1 item below 1280×720/);
  assert.match(text, /3 items without project rights yet/);
  assert.match(text, /2 items are the same file as another item/);
  assert.match(await hookScene.locator(`[data-clip="${clip.id}"]`).innerText(), /video, 3\.0 s\) · shorter than one shot, project rights pending/);
  assert.match(await panel.locator('[data-coverage-summary]').innerText(), /Script v2: 1 of 1 scenes covered · 0 with a gap · 0 with a documented fallback · 0 repeated items · 2 duplicate files/);
  await page.screenshot({ path: resolve(out, 'media-coverage.png'), fullPage: true });
  await page.goto(renderStep);
  await page.waitForLoadState('networkidle');
  assert.equal(await gapBlocker.count(), 0);
  checks.push('with a 3 s clip and the same file twice the scene counts as covered (3 items, 19.0 s) but warns: clip shorter than one shot, item below 1280×720, items without project rights, 2 items are the same file; step 7 no longer lists the coverage gap');

  // 4. Without the media again: document a fallback in the UI; the blocker disappears.
  await decideProjectMedia(conn, project.id, { assetIds: [clip.id, s1.id, s2.id], decision: 'remove', note: null });
  await page.goto(mediaStep);
  await page.locator('.media-coverage[data-coverage-gaps="1"]').waitFor();
  const form = hookScene.getByRole('form', { name: 'Fallback for g-hook-1' });
  await form.getByLabel('Fallback').selectOption('variant');
  const save = form.getByRole('button', { name: 'Document fallback' });
  await form.getByLabel('Why (10–500 characters)').fill('short');
  assert.equal(await save.isDisabled(), true);
  await form.getByLabel('Why (10–500 characters)').fill('Use the still satellite image with the wind-speed lower third.');
  await save.click();
  await panel.getByRole('status').filter({ hasText: 'The fallback for g-hook-1 is documented.' }).waitFor();
  await page.locator('.media-coverage[data-coverage-gaps="0"]').waitFor();
  assert.equal(await hookScene.getAttribute('data-status'), 'fallback');
  await hookScene.locator('[data-fallback="variant"]').getByText(/Fallback \(revision 1\): Use the scene variant from the script – Use the still satellite image/).waitFor();
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  await page.screenshot({ path: resolve(out, 'media-coverage-fallback.png'), fullPage: true });
  await page.goto(renderStep);
  await page.waitForLoadState('networkidle');
  assert.equal(await gapBlocker.count(), 0);
  checks.push('a documented fallback (variant, reason ≥ 10 characters; a too short reason keeps the button disabled) turns the gap into "Fallback documented" and removes the step 7 blocker; 0 serious or critical axe violations');

  // 5. Withdrawing restores the blocker; a new motif makes a fallback outdated.
  const withdrawn = await call('POST', api, { segmentId: 'g-hook-1', kind: 'withdrawn', reason: 'Real footage will be searched again.' });
  assert.equal(withdrawn.status, 201);
  assert.equal(withdrawn.body.report.summary.gaps, 1);
  const again = await call('POST', api, { segmentId: 'g-hook-1', kind: 'longer_shots', reason: 'One long satellite shot is enough here.' });
  assert.equal(again.body.report.scenes.find((s) => s.segmentId === 'g-hook-1').fallback.revision, 3);
  doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-hook' });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 2, origin: 'edited' });
  doc = {
    ...doc,
    sections: doc.sections.map((s) => s.id !== 's-hook' ? s : {
      ...s,
      segments: s.segments.map((g) => g.id === 'g-hook-1' ? { ...g, visualIntent: { ...g.visualIntent, subject: 'Storm surge on the coast road' } } : g),
    }),
  };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 3, origin: 'edited' });
  doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: 's-hook' });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 4, origin: 'edited' });
  await recordScriptApproval(conn, project.id, { scriptVersion: 5, decision: 'approved', blockers: [] });
  await page.goto(mediaStep);
  await page.locator('.media-coverage[data-coverage-gaps="1"]').waitFor();
  await hookScene.getByText('The documented fallback was written for an earlier motif of this scene.').waitFor();
  await page.goto(renderStep);
  await gapBlocker.waitFor();
  checks.push('withdrawing the fallback (revision 2) brings the gap back; after a new motif in an approved script version the latest fallback (revision 3) is shown as outdated and step 7 lists the gap again');

  // 6. Guards.
  const bad = [
    [{ segmentId: 'g-hook-1', kind: 'variant' }, 'body'],
    [{ segmentId: 'g-hook-1', kind: 'magic', reason: 'long enough reason' }, 'kind'],
    [{ segmentId: 'g-hook-1', kind: 'variant', reason: 'short' }, 'reason'],
    [{ segmentId: '1bad', kind: 'variant', reason: 'long enough reason' }, 'segmentId'],
  ];
  for (const [body, field] of bad) {
    const r = await call('POST', api, body);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.details.field, field);
  }
  const generated = await call('POST', api, { segmentId: 'g-science-1', kind: 'variant', reason: 'Diagram scenes need no footage.' });
  assert.equal(generated.status, 409);
  assert.equal(generated.body.error.code, 'scene_not_searchable');
  const unknown = await call('POST', api, { segmentId: 'g-nope', kind: 'variant', reason: 'Long enough reason.' });
  assert.equal(unknown.status, 409);
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/media-coverage')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/media-coverage')).status, 404);
  const cross = await fetch(origin + api, {
    method: 'POST',
    headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ segmentId: 'g-hook-1', kind: 'variant', reason: 'Long enough reason.' }),
  });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  checks.push('guards: missing, unknown or too short fields 400 with the field, renderer-built or unknown scene 409 scene_not_searchable, anonymous 401, query 400, bad id 400, unknown project 404, cross-site 403, DELETE 405');

  // 7. Append-only, audited, locked in review.
  await assert.rejects(conn.pool.query('UPDATE media_coverage_fallbacks SET reason = $2 WHERE project_id = $1', [project.id, 'changed afterwards']), /append-only/);
  const audit = await conn.pool.query(`SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1 AND event_type = 'project.media_coverage_fallback'`, [project.id]);
  assert.equal(audit.rows[0].n, 3);
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, { segmentId: 'g-hook-1', kind: 'variant', reason: 'Long enough reason.' });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  checks.push('fallback notes are append-only and audited (3 revisions); in review a new note is refused (409 media_locked)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('109 media coverage PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
