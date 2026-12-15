// Roadmap 110: media selection per scene, end to end in real Chrome. A project with an approved
// script (example: one footage scene needing two shots) and three project media. Step 4 ranks
// the options with reasons; "Preselect media" assigns the two best matches (version 1). The
// editor rejects one, marks a favourite, assigns it and confirms the scene in the UI. A better
// clip arrives and the preselection runs again: the confirmed scene stays exactly as it was.
// Hand-made unconfirmed scenes are kept too. Parallel changes are refused (409), versions stay
// readable, rows are append-only, the lock holds in review; axe WCAG 2.1 AA.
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
const out = resolve(repo, '.tmp-media-selection-110-qa');
mkdirSync(out, { recursive: true });
const port = 3210;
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
  throw new Error('110 runs only against the disposable bda_test database with synthetic credentials');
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
const SNAP_HASH = '9'.repeat(64);

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  // 1. A project with the example script and three project media.
  const { project } = await createProject(conn, { title: 'QA 110 Selection ' + tag });
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), SNAP_HASH],
  );
  let doc = { ...structuredClone(example), projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH } };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: null, origin: 'manual' });
  for (const s of doc.sections) doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' });

  const asset = (n, kind, title, extra = {}) => createMediaAsset(conn, {
    provider: 'qa_archive', providerAssetId: tag + '-' + n, kind, title,
    originUrl: 'https://archive.qa-110.example/item/' + n, creator: 'Synthetic archive',
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg', fileSha256: null, sizeBytes: null,
    durationMs: kind === 'video' ? 12_000 : null, width: 1920, height: 1080, ...extra,
  });
  const a = await asset('a', 'video', `Storm rapid intensification satellite loop ${tag}`);
  const b = await asset('b', 'video', `Satellite storm intensification clip ${tag}`, { width: 1280, height: 720, durationMs: 4000 });
  const c = await asset('c', 'image', `Harbour at sunset ${tag}`);
  await decideProjectMedia(conn, project.id, { assetIds: [a.id, b.id, c.id], decision: 'approved', note: null });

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
  const api = '/api/v1/projects/' + project.id + '/media-selection';
  const mediaStep = browserOrigin + '/admin/projects/' + project.id + '/studio/media-library';
  const panel = page.locator('.media-selection');
  const hook = panel.locator('[data-selection-scene="g-hook-1"]');
  const option = (id) => hook.locator(`[data-option="${id}"]`);

  // 2. Before the script approval: hint, 409.
  await page.goto(mediaStep);
  await panel.getByRole('heading', { name: 'Media selection per scene', level: 3 }).waitFor();
  await panel.getByText('The selection per scene starts once the script is approved in step 5.').waitFor();
  const early = await call('POST', api, {});
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'script_not_approved');
  checks.push('without an approved script step 4 explains that the selection starts after the approval; the preselection is refused (409 script_not_approved)');

  // 3. Ranked options with reasons; the preselection assigns the two best matches (version 1).
  await recordScriptApproval(conn, project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  await page.goto(mediaStep);
  await panel.getByText(/No selection yet · 0 of 1 scenes confirmed/).waitFor();
  const order = await hook.locator('[data-option]').evaluateAll((els) => els.map((e) => e.getAttribute('data-option')));
  assert.deepEqual(order, [a.id, b.id, c.id]);
  assert.match(await option(a.id).innerText(), /Fit \d+\/100: matches the motif, Full HD, landscape, long enough for a shot, project rights pending/);
  assert.match(await option(b.id).innerText(), /HD, landscape, shorter than one shot/);
  assert.match(await option(c.id).innerText(), /does not match the motif/);
  assert.equal(await panel.locator('[data-selection-scene="g-science-1"]').count(), 0);
  await panel.getByRole('button', { name: 'Preselect media' }).click();
  await panel.getByRole('status').filter({ hasText: 'Preselection saved as version 1' }).waitFor();
  await page.locator('.media-selection[data-selection-version="1"]').waitFor();
  assert.equal(await option(a.id).getAttribute('data-assigned'), 'true');
  assert.equal(await option(b.id).getAttribute('data-assigned'), 'true');
  assert.equal(await option(c.id).getAttribute('data-assigned'), 'false');
  assert.equal(await hook.getAttribute('data-source'), 'auto');
  checks.push('options ranked by motif, quality and rights with visible reasons (1080p clip first, the 4 s clip "shorter than one shot", the harbour image "does not match the motif"); "Preselect media" assigns the two best matches as version 1');

  // 4. The editor rejects b, favourites c, assigns c and confirms the scene (versions 2–5).
  await hook.getByRole('button', { name: 'Reject: ' + b.title }).click();
  await page.locator('.media-selection[data-selection-version="2"]').waitFor();
  assert.equal(await option(b.id).getAttribute('data-rejected'), 'true');
  assert.equal(await option(b.id).getAttribute('data-assigned'), 'false');
  await hook.getByRole('button', { name: 'Favourite: ' + c.title }).click();
  await page.locator('.media-selection[data-selection-version="3"]').waitFor();
  assert.equal(await hook.locator('[data-option]').first().getAttribute('data-option'), c.id, 'favourite first');
  await hook.getByRole('button', { name: 'Assign: ' + c.title }).click();
  await page.locator('.media-selection[data-selection-version="4"]').waitFor();
  await hook.getByLabel('Selection confirmed').click();
  await panel.getByRole('status').filter({ hasText: 'The selection of g-hook-1 is confirmed; the preselection will not change it.' }).waitFor();
  await page.locator('.media-selection[data-selection-version="5"]').waitFor();
  assert.equal(await hook.getAttribute('data-confirmed'), 'true');
  assert.equal(await hook.getAttribute('data-source'), 'manual');
  assert.match(await hook.innerText(), /Needs 2 shots · 2 assigned \(chosen by hand\) · confirmed/);
  await page.screenshot({ path: resolve(out, 'media-selection.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push('in the UI the editor rejects the short clip, makes the harbour image a favourite (listed first), assigns it and confirms the scene: versions 2–5, scene "chosen by hand · confirmed"; 0 serious or critical axe violations');

  // 5. A better clip arrives: the preselection keeps the confirmed scene exactly as it was.
  const d = await asset('d', 'video', `Storm rapid intensification satellite loop HD ${tag}`);
  await decideProjectMedia(conn, project.id, { assetIds: [d.id], decision: 'approved', note: null });
  await page.goto(mediaStep);
  await option(d.id).waitFor();
  await panel.getByRole('button', { name: 'Preselect media' }).click();
  await panel.getByRole('status').filter({ hasText: 'The preselection had nothing to change.' }).waitFor();
  const after = await call('GET', api);
  const scene = after.body.scenes.find((s) => s.segmentId === 'g-hook-1');
  assert.deepEqual([scene.assigned, scene.rejected, scene.favorites, scene.confirmed], [[a.id, c.id], [b.id], [c.id], true]);
  assert.equal(after.body.run.version, 5);
  checks.push('a new, better clip is approved for the project and "Preselect media" runs again: "nothing to change" – the confirmed scene keeps [clip a, harbour image], the rejection and the favourite (still version 5)');

  // 6. Unconfirmed but hand-made: also kept. Parallel change: 409.
  const v5 = await call('POST', api + '/scene', { segmentId: 'g-hook-1', assigned: [c.id], rejected: [b.id], favorites: [c.id], confirmed: false, expectedVersion: 5 });
  assert.equal(v5.status, 201);
  const auto = await call('POST', api, {});
  assert.equal(auto.status, 200);
  assert.equal(auto.body.created, false);
  assert.deepEqual(auto.body.scenes.find((s) => s.segmentId === 'g-hook-1').assigned, [c.id]);
  const stale = await call('POST', api + '/scene', { segmentId: 'g-hook-1', assigned: [a.id], rejected: [], favorites: [], confirmed: true, expectedVersion: 5 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'selection_conflict');
  checks.push('a hand-made but unconfirmed scene is kept by the preselection too; a change based on an old version is refused (409 selection_conflict) instead of overwriting');

  // 7. Guards.
  const base = { segmentId: 'g-hook-1', assigned: [], rejected: [], favorites: [], confirmed: false, expectedVersion: 6 };
  for (const [body, field] of [
    [{ ...base, assigned: [a.id], rejected: [a.id] }, 'rejected'],
    [{ ...base, assigned: ['nope'] }, 'assigned'],
    [{ ...base, confirmed: 'yes' }, 'confirmed'],
    [{ segmentId: 'g-hook-1' }, 'body'],
  ]) {
    const r = await call('POST', api + '/scene', body);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.details.field, field);
  }
  const outside = await asset('x', 'video', `Storm satellite outside the project ${tag}`);
  const invalid = await call('POST', api + '/scene', { ...base, assigned: [outside.id] });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.body.error.code, 'selection_invalid');
  const generated = await call('POST', api + '/scene', { ...base, segmentId: 'g-science-1' });
  assert.equal(generated.body.error.code, 'scene_not_searchable');
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?version=0')).status, 400);
  assert.equal((await call('GET', api + '?version=99')).status, 404);
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/media-selection')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/media-selection')).status, 404);
  assert.equal((await call('POST', api, { auto: true })).status, 400);
  const cross = await fetch(origin + api, { method: 'POST', headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  assert.equal((await call('GET', api + '/scene')).status, 405);
  const v1 = await call('GET', api + '?version=1');
  assert.deepEqual(v1.body.scenes.find((s) => s.segmentId === 'g-hook-1').assigned, [a.id, b.id]);
  checks.push('guards: assigned and rejected at once, bad ids, bad flags or missing fields 400 with the field; media outside the project 409 selection_invalid; renderer-built scene 409; anonymous 401; bad or unknown version 400/404; bad id 400; unknown project 404; non-empty preselection body 400; cross-site 403; wrong methods 405; version 1 stays readable');

  // 8. Append-only, audited, locked in review.
  await assert.rejects(conn.pool.query('DELETE FROM media_selection_versions WHERE project_id = $1', [project.id]), /append-only/);
  const audit = await conn.pool.query(`SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1 AND event_type = 'project.media_selection'`, [project.id]);
  assert.equal(audit.rows[0].n, 6);
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, {});
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  checks.push('selection versions are append-only and audited (6 versions); in review a preselection or change is refused (409 media_locked)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('110 media selection PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
