// Roadmap 104: studio step 4 media gallery end to end in real Chrome. Own uploads (103, real
// media worker) and a provider asset appear as tiles with previews; a clip plays in the detail
// panel (Range from the private library); filters narrow the grid; several clips are approved
// and rejected for one project at once, one is removed again; decisions stay per project and
// never clear rights; everything locks in review. Guards and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import {
  createMediaAsset,
  createProject,
  openDatabase,
  transitionProjectStatus,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-gallery-104-qa');
mkdirSync(out, { recursive: true });
const port = 3203;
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
  throw new Error('104 runs only against the disposable bda_test database with synthetic credentials');
}

const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-gallery104-'));
chmodSync(root, 0o700);
const media = mkdtempSync(join(tmpdir(), 'bda-104-media-'));
const env = { ...process.env, BDA_STORAGE_TEST: '1', BDA_MEDIA_TEST_STORAGE_ROOT: root };
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
const tag = Date.now().toString(36);

// Synthetic media made for this check.
const files = {
  still: `coast-still-${tag}.jpg`,
  hd: `surge-hd-${tag}.mp4`,
  sd: `surge-sd-${tag}.mp4`,
};
ff('-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=1', '-frames:v', '1', join(media, files.still));
ff('-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', join(media, files.hd));
ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', join(media, files.sd));

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...env, NODE_ENV: 'production' },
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
let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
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
    try { json = text ? JSON.parse(text) : null; } catch { /* binary */ }
    return { status: res.status, body: json, headers: res.headers };
  };

  // 1. Library: three own uploads through 103 (real worker) and one provider asset.
  for (const [file, type] of [[files.still, 'image/jpeg'], [files.hd, 'video/mp4'], [files.sd, 'video/mp4']]) {
    const res = await fetch(origin + '/api/v1/media-uploads', {
      method: 'POST',
      headers: { Cookie: cookies, origin, 'content-type': type, 'x-file-name': encodeURIComponent(file) },
      body: readFileSync(join(media, file)),
    });
    assert.equal(res.status, 202, file);
  }
  const worker = spawnSync('node', ['apps/worker/dist/run-media-103.js'], {
    cwd: repo, env: { ...env, BDA_MEDIA_ONCE: '1' }, encoding: 'utf8', timeout: 300_000,
  });
  assert.equal(worker.status, 0, worker.stderr);
  const uploads = (await call('GET', '/api/v1/media-uploads')).body.uploads;
  const assetOf = (file) => {
    const u = uploads.find((x) => x.displayName === file);
    assert.equal(u?.status, 'accepted', file + ' ' + u?.problems);
    return u.assetId;
  };
  const ids = { still: assetOf(files.still), hd: assetOf(files.hd), sd: assetOf(files.sd) };
  const provider = await createMediaAsset(conn, {
    provider: 'qa_archive',
    providerAssetId: 'qa-104-' + tag,
    kind: 'image',
    title: `Archive map ${tag}`,
    originUrl: 'https://archive.example.org/items/qa-104-' + tag,
    creator: 'Synthetic archive',
    mimeType: 'image/png',
    fileSha256: null,
    sizeBytes: null,
    durationMs: null,
    width: 800,
    height: 600,
  });
  ids.archive = provider.id;
  const { project } = await createProject(conn, { title: 'QA 104 Gallery ' + tag });
  const { project: other } = await createProject(conn, { title: 'QA 104 Other ' + tag });
  checks.push('library: JPEG 1920×1080, MP4 1080p and MP4 360p accepted by the 103 worker, plus one provider image');

  // 2. Studio step 4 shows the gallery.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  await page.getByRole('heading', { name: 'Media for this project', level: 3 }).waitFor();
  await page.getByLabel('Search library').fill(tag);
  const tile = (id) => page.locator(`[data-asset="${id}"]`);
  const tiles = page.locator('[data-asset]');
  await page.waitForFunction((n) => document.querySelectorAll('[data-asset]').length === n, 4);
  // Previews: the still from the private library, the clip as a video frame.
  await tile(ids.still).locator('img.media-thumb').evaluate((img) =>
    img.complete && img.naturalWidth ? null : new Promise((ok, no) => { img.onload = ok; img.onerror = no; }));
  assert.equal(await tile(ids.still).locator('img.media-thumb').evaluate((img) => img.naturalWidth), 1920);
  await tile(ids.hd).locator('video.media-thumb').waitFor();
  assert.match(await tile(ids.hd).innerText(), /Video · Own uploads · 1080p · 0:03/);
  assert.match(await tile(ids.sd).innerText(), /SD · 0:02/);
  assert.match(await tile(ids.archive).innerText(), /No preview/);
  for (const id of Object.values(ids)) {
    assert.equal(await tile(id).locator('[data-rights]').innerText(), 'Rights not reviewed');
  }
  checks.push('step 4 lists the four assets as tiles: library still loads (1920 px), clips show a video frame, kind/provider/resolution/duration and "Rights not reviewed" on every tile');

  // 3. Detail panel with the video player (Range from the library).
  await tile(ids.hd).getByRole('button', { name: /^Details:/ }).click();
  const detail = page.locator(`[data-gallery-detail="${ids.hd}"]`);
  await detail.waitFor();
  const player = detail.locator('video[controls]');
  await player.waitFor();
  await page.waitForFunction((id) => {
    const v = document.querySelector(`[data-gallery-detail="${id}"] video`);
    return v && v.readyState >= 1 && v.duration > 2.5;
  }, ids.hd, { timeout: 20_000 });
  await player.evaluate((v) => { v.muted = true; return v.play(); });
  await page.waitForFunction((id) => document.querySelector(`[data-gallery-detail="${id}"] video`).currentTime > 0.3, ids.hd, { timeout: 20_000 });
  assert.match(await detail.innerText(), /1920×1080/);
  await detail.getByRole('button', { name: 'Close details' }).click();
  checks.push('the detail panel plays the 1080p clip (duration ~3 s, playback advances) and shows its dimensions');

  // 4. Filters.
  const count = async () => tiles.count();
  await page.getByLabel('Type').selectOption('video');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 2);
  await page.getByLabel('Resolution').selectOption('full_hd');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 1);
  assert.equal(await tiles.first().getAttribute('data-asset'), ids.hd);
  await page.getByLabel('Type').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 2);
  await page.getByLabel('Resolution').selectOption('');
  await page.getByLabel('Provider').selectOption('qa_archive');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 1);
  await page.getByLabel('Provider').selectOption('');
  await page.getByLabel('Rights').selectOption('cleared');
  await page.getByText('No media matches these filters.').waitFor();
  await page.getByLabel('Rights').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 4);
  assert.equal(await count(), 4);
  checks.push('filters: type video → 2, plus 1080p → 1 (the HD clip), 1080p alone → 2, provider → 1, rights cleared → none');

  // 5. Several at once: approve two, reject one with a note, remove one again.
  await tile(ids.hd).getByRole('checkbox').check();
  await tile(ids.still).getByRole('checkbox').check();
  await page.locator('[data-selected-count="2"]').waitFor();
  await page.getByRole('button', { name: 'Approve selected' }).click();
  await page.getByRole('status').filter({ hasText: '2 assets approved for this project.' }).waitFor();
  await page.locator(`[data-asset="${ids.hd}"][data-decision="approved"]`).waitFor();
  await page.locator(`[data-asset="${ids.still}"][data-decision="approved"]`).waitFor();
  await page.locator('[data-selected-count="0"]').waitFor();
  await tile(ids.sd).getByRole('checkbox').check();
  await page.getByLabel('Note (optional)').fill('Too low resolution for the opener');
  await page.getByRole('button', { name: 'Reject selected' }).click();
  await page.getByRole('status').filter({ hasText: '1 asset rejected for this project.' }).waitFor();
  await page.locator(`[data-asset="${ids.sd}"][data-decision="rejected"]`).waitFor();
  await page.locator('[data-gallery-totals]').filter({ hasText: '2 approved · 1 rejected for this project · 2 approved still wait for a rights clearance' }).waitFor();
  await page.getByLabel('Decision').selectOption('approved');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 2);
  await page.getByLabel('Decision').selectOption('');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset]').length === 4);
  await tile(ids.still).getByRole('button', { name: /^Details:/ }).click();
  const stillDetail = page.locator(`[data-gallery-detail="${ids.still}"]`);
  await stillDetail.getByRole('button', { name: 'Remove from project' }).click();
  await page.getByRole('status').filter({ hasText: '1 asset removed from this project.' }).waitFor();
  await page.locator(`[data-asset="${ids.still}"][data-decision="open"]`).waitFor();
  const rows = await conn.pool.query(
    'SELECT asset_id, decision, note FROM project_media WHERE project_id = $1 ORDER BY decision',
    [project.id],
  );
  assert.deepEqual(rows.rows.map((r) => [r.asset_id, r.decision, r.note]), [
    [ids.hd, 'approved', null],
    [ids.sd, 'rejected', 'Too low resolution for the opener'],
  ]);
  const audit = await conn.pool.query(
    "SELECT details->>'decision' AS d FROM audit_events WHERE project_id = $1 AND event_type = 'project.media_decision' ORDER BY created_at",
    [project.id],
  );
  assert.deepEqual(audit.rows.map((r) => r.d), ['approved', 'rejected', 'remove']);
  const rights = await conn.pool.query(
    "SELECT count(*)::int AS n FROM asset_licenses WHERE asset_id = ANY($1::uuid[]) AND status = 'cleared'",
    [Object.values(ids)],
  );
  assert.equal(rights.rows[0].n, 0, 'approving never clears rights');
  const otherView = await call('GET', '/api/v1/projects/' + other.id + '/media?q=' + tag);
  assert.ok(otherView.body.items.every((i) => i.decision === null), 'other project untouched');
  checks.push('two clips approved at once, one rejected with a note, one removed again via the detail panel; stored per project with audit events; rights stay unreviewed; the other project is untouched');

  await page.screenshot({ path: resolve(out, 'media-gallery.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push('0 serious or critical axe violations in step 4 with the detail panel open');

  // 6. File route and API guards.
  const file = '/api/v1/media-assets/' + ids.hd + '/file';
  assert.equal((await fetch(origin + file)).status, 401);
  const ranged = await call('GET', file, undefined, { range: 'bytes=0-99' });
  assert.equal(ranged.status, 206);
  assert.match(ranged.headers.get('content-range'), /^bytes 0-99\/\d+$/);
  assert.equal(ranged.headers.get('content-type'), 'video/mp4');
  assert.match(ranged.headers.get('content-security-policy'), /sandbox/);
  assert.equal(ranged.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('GET', file, undefined, { range: 'bytes=999999999-' })).status, 416);
  assert.equal((await call('GET', '/api/v1/media-assets/' + ids.archive + '/file')).status, 404);
  assert.equal((await call('GET', '/api/v1/media-assets/not-a-uuid/file')).status, 400);
  assert.equal((await call('POST', file, {})).status, 405);
  const api = '/api/v1/projects/' + project.id + '/media';
  assert.equal((await fetch(origin + api)).status, 401);
  assert.equal((await call('GET', api + '?resolution=8k')).status, 400);
  assert.equal((await call('GET', api + '?page=2')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/media')).status, 404);
  assert.equal((await call('POST', api, { assetIds: [ids.hd], decision: 'cleared' })).status, 400);
  assert.equal((await call('POST', api, { assetIds: [ids.hd, ids.hd], decision: 'approved' })).status, 400);
  assert.equal((await call('POST', api, { assetIds: ['00000000-0000-4000-8000-000000000000'], decision: 'approved' })).status, 404);
  const cross = await fetch(origin + api, {
    method: 'POST',
    headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ assetIds: [ids.hd], decision: 'rejected' }),
  });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  checks.push('file route: anonymous 401, Range 206 with sandbox CSP and nosniff, 416, provider asset without file 404, bad id 400, POST 405; gallery API: 401, bad filter 400, unknown project 404, bad body 400, unknown asset 404, cross-site 403, DELETE 405');

  // 7. Locked in review.
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', api, { assetIds: [ids.still], decision: 'approved' });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  await page.reload();
  await page.getByRole('heading', { name: 'Media for this project', level: 3 }).waitFor();
  await page.locator('[data-gallery-totals]').filter({ hasText: 'locked while the project is in review' }).waitFor();
  await page.locator('[data-asset]').first().getByRole('checkbox').check();
  assert.equal(await page.getByRole('button', { name: 'Approve selected' }).isDisabled(), true);
  checks.push('in review the decisions are locked: API 409 media_locked, the page says so and the actions are disabled');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('104 media gallery PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
