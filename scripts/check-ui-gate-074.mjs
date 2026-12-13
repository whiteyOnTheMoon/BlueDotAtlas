// Roadmap 074: UI gate with one saved demo project, end to end in real Chrome:
// dashboard → studio (all seven steps, gating, autosave) → render view → public release →
// withdrawal, plus a repeated wrong-access check. Synthetic media only (FFmpeg test pattern).
// Needs: built web app, migrated bda_test, CI=true, BDA_STORAGE_TEST=1, BDA_WORKER_SYNTHETIC_TEST=1,
// BDA_RENDER_046_SYNTHETIC_PROOF=TRUE, ffmpeg, CI-only synthetic admin credentials.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import {
  markVideoReady,
  openDatabase,
  publishVideo,
  updateVideoMetadata,
  withdrawVideo,
} from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
// Same fixed manifest the 046 queue stores for its synthetic render (packages/db/src/render-046.ts).
const RENDER_046_MANIFEST = { kind: 'original_synthetic_046', profile: '1080p30-h264-aac-faststart', scope: 'SYNTHETIC_EXPORT_QA_ONLY' };
const out = resolve(repo, '.tmp-ui-gate-074-qa');
mkdirSync(out, { recursive: true });
const port = 3174;
const origin = 'http://127.0.0.1:' + port;
const browserOrigin = 'http://localhost:' + port;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (
  process.env.BDA_DB_TEST !== '1' ||
  process.env.BDA_STORAGE_TEST !== '1' ||
  process.env.BDA_WORKER_SYNTHETIC_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH ||
  !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
  dbUrl.pathname !== '/bda_test'
) {
  throw new Error('074 runs only against the disposable bda_test database with synthetic credentials');
}

// Isolated private storage root with one synthetic render (same rules as 066).
const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-074-'));
chmodSync(root, 0o700);
const tag = 'qa074' + Date.now().toString(36);
const mediaKey = 'rendered/jobs/' + tag + '/film.mp4';
function store(key, bytes) {
  let dir = root;
  for (const part of key.split('/').slice(0, -1)) {
    dir = join(dir, part);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  writeFileSync(join(dir, key.split('/').at(-1)), bytes, { mode: 0o600 });
  return createHash('sha256').update(bytes).digest('hex');
}
const scratch = mkdtempSync(join(tmpdir(), 'bda-074-media-'));
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-shortest', '-movflags', '+faststart', join(scratch, 'film.mp4')]);
const mediaSha = store(mediaKey, readFileSync(join(scratch, 'film.mp4')));
rmSync(scratch, { recursive: true, force: true });

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...process.env, NODE_ENV: 'production', BDA_046_TEST_STORAGE_ROOT: root },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });
server.stderr.on('data', (d) => { log = (log + String(d)).slice(-4000); });

const conn = openDatabase();
const q = async (text, args = []) => (await conn.pool.query(text, args)).rows;
const checks = [];
const shots = [];
async function shot(page, name) {
  await page.screenshot({ path: resolve(out, name + '.png'), fullPage: true });
  shots.push(name);
}

const STEP_NOTES = [
  'Pacific hurricane season 2026\nWhy El Niño made the eastern Pacific so active.',
  'NOAA season summary https://www.noaa.gov/news\nNASA SVS 5681 https://svs.gsfc.nasa.gov/5681',
  'Angle: rapid intensification explained with one storm.',
  'NASA SVS 5683 sea surface temperature; GPM 3D of Polo.',
  'Script draft V1: context, news, meaning, future, takeaway.',
  'Calm, clear documentary voice; 2.2 words per second.',
  '1080p30, chapter pauses under 3 s, own music with ducking.',
];

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => { pageErrors.push('unexpected dialog: ' + d.message()); void d.dismiss(); });

  // 1. Dashboard: create the demo project (a draft only, no render job).
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  await page.locator('#dashboard-new-title').fill('Demo 074: Pacific hurricane season 2026');
  await page.locator('#dashboard-new-title').press('Enter');
  await page.waitForURL(/\/admin\/projects\/[0-9a-f-]{36}$/);
  const projectId = page.url().split('/').at(-1);
  const [version] = await q('SELECT id FROM project_versions WHERE project_id = $1', [projectId]);
  assert.equal((await q('SELECT count(*)::int n FROM render_jobs WHERE project_version_id = $1', [version.id]))[0].n, 0);
  checks.push('dashboard: "+ Create New Video" creates one draft, 0 render jobs');

  // 2. Studio: fill and submit all seven steps through the UI; gating shrinks to approvals only.
  await page.getByRole('link', { name: 'Open seven-step studio' }).click();
  await page.waitForURL('**/studio/new-video');
  await page.getByText('Before render: 17 items are still missing.', { exact: false }).waitFor();
  for (let n = 1; n <= 7; n++) {
    await page.locator('#wizard-editor-notes').fill(STEP_NOTES[n - 1]);
    await page.getByText('Draft revision 1', { exact: true }).waitFor({ timeout: 15000 });
    await page.getByRole('heading', { name: 'Required input complete' }).waitFor();
    await page.getByRole('button', { name: 'Submit for editorial review' }).click();
    await page.getByText('Submitted · not approved').waitFor();
    if (n < 7) {
      await page.locator('nav.studio-pager a[rel="next"]').click();
      await page.waitForURL('**/studio/*');
      await page.getByText('Step ' + (n + 1) + ' of 7').waitFor();
    }
  }
  await page.getByRole('heading', { name: 'Render checklist' }).waitFor();
  const reasons = page.locator('#render-blocked-reasons > li');
  assert.deepEqual(await reasons.evaluateAll((li) => li.map((x) => x.dataset.code)), [
    'script_approval_missing', 'rights_approval_missing', 'render_approval_missing',
  ]);
  assert.equal(await page.locator('nav[aria-label="Studio steps"] [data-gate="submitted"]').count(), 7);
  checks.push('studio: 7 steps filled and submitted in the UI; checklist shows only the 3 missing approvals');
  await shot(page, '02-studio-approvals-missing');

  // Approvals have no UI yet (later milestone); an editor grants them in the database.
  for (const scope of ['script', 'rights', 'render'])
    await q(`INSERT INTO approvals (project_version_id, scope, status, decided_at) VALUES ($1, $2, 'approved', now())`, [version.id, scope]);
  await page.getByRole('button', { name: 'Reload latest saved wizard' }).click();
  await page.locator('[data-code="studio_render_not_connected"]').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Start render' }).isDisabled(), true, 'studio still never starts a render');
  await page.getByText('Before render: nothing is missing.').waitFor();
  checks.push('studio: with approvals the checklist is empty and "Start render" stays locked');
  await shot(page, '03-studio-ready-locked');

  // 3. Render view: a succeeded synthetic render (as the queue worker would store it).
  const [art] = await q(
    `INSERT INTO artifacts (project_version_id, kind, rights_status, storage_key, checksum_sha256)
     VALUES ($1, 'render', 'cleared', $2, $3) RETURNING id`, [version.id, mediaKey, mediaSha]);
  const [vid] = await q(
    `INSERT INTO videos (project_id, project_version_id, title, status, duration_ms, final_artifact_id)
     VALUES ($1, $2, 'Demo 074 render', 'rendered', 4000, $3) RETURNING id`, [projectId, version.id, art.id]);
  const started = new Date(Date.now() - 6 * 60_000);
  await q(
    `INSERT INTO render_jobs (project_version_id, video_id, status, progress_pct, attempt, max_attempts, manifest, started_at, finished_at)
     VALUES ($1, $2, 'succeeded', 100, 1, 1, $3::jsonb, $4, $5)`,
    [version.id, vid.id, JSON.stringify(RENDER_046_MANIFEST), started, new Date(started.getTime() + 2 * 60_000)]);

  await page.goto(browserOrigin + '/admin');
  const card = page.locator('[data-project-id="' + projectId + '"]');
  await card.getByText('Render approved').waitFor();
  await card.getByText(/min per film minute|succeeded/i).first().waitFor();
  checks.push('dashboard card: approval level "Render approved" and render tempo after the job');

  await page.goto(browserOrigin + '/admin/projects/' + projectId + '/video');
  const player = page.locator('video');
  await player.waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 1, null, { timeout: 15000 });
  await page.locator('[data-publication="unpublished"]').getByText('unpublished · not public').waitFor();
  checks.push('render view: private player loads the file; status shows "unpublished · not public"');
  await shot(page, '04-render-view-unpublished');

  // 4. Public release: invisible until published, visible after, gone again after withdrawal.
  const slug = 'demo-074-' + tag;
  const base = origin + '/videos/' + slug;
  await updateVideoMetadata(conn, vid.id, { title: 'Demo 074 Pacific Hurricanes', slug, description: 'Synthetic UI gate film.', language: 'en' });
  await markVideoReady(conn, vid.id);
  assert.equal((await fetch(base)).status, 404, 'ready is not public');
  assert.doesNotMatch(await (await fetch(origin + '/')).text(), /Demo 074 Pacific Hurricanes/);
  await publishVideo(conn, vid.id);
  assert.equal((await fetch(base)).status, 200);
  const publicPage = await context.newPage();
  await publicPage.goto(browserOrigin + '/');
  await publicPage.getByText('Demo 074 Pacific Hurricanes').first().waitFor();
  await publicPage.goto(browserOrigin + '/videos/' + slug);
  await publicPage.getByRole('heading', { name: 'Demo 074 Pacific Hurricanes' }).waitFor();
  await shot(publicPage, '05-public-video-page');
  await page.reload();
  await page.locator('[data-publication="published"]').getByText('published · publicly visible').waitFor();
  await page.goto(browserOrigin + '/admin');
  await card.getByText('Published').first().waitFor();
  checks.push('public release: 404 while ready; after publish listed on / and /videos/<slug> 200; admin shows "published"');

  await withdrawVideo(conn, vid.id);
  assert.equal((await fetch(base)).status, 404, 'withdrawn is not public');
  assert.doesNotMatch(await (await fetch(origin + '/')).text(), /Demo 074 Pacific Hurricanes/);
  await page.goto(browserOrigin + '/admin/projects/' + projectId + '/video');
  await page.locator('[data-publication="unpublished"]').waitFor();
  checks.push('withdrawal: gone from / and /videos/<slug> at once; admin back to "unpublished"');

  // 5. Wrong access repeated for the demo project: no cookie and a forged cookie.
  const forged = { Cookie: '__Host-bda-session=' + 'a'.repeat(43) };
  const adminPaths = [
    '/admin', '/admin/projects/' + projectId, '/admin/projects/' + projectId + '/studio/new-video',
    '/admin/projects/' + projectId + '/studio/video-production', '/admin/projects/' + projectId + '/video',
    '/admin/projects/' + projectId + '/wizard', '/admin/ui-states',
  ];
  for (const path of adminPaths)
    for (const headers of [{}, forged]) {
      const r = await fetch(origin + path, { redirect: 'manual', headers });
      assert.ok([307, 308].includes(r.status), path + ' must redirect anonymous access, got ' + r.status);
      assert.doesNotMatch(await r.text(), /Demo 074|Pacific hurricane season/, path + ' leaks nothing');
    }
  const apiPaths = [
    '/api/v1/projects/' + projectId, '/api/v1/projects/' + projectId + '/wizard',
    '/api/v1/projects/' + projectId + '/videos', '/api/v1/videos/' + vid.id + '/file',
  ];
  for (const path of apiPaths)
    for (const headers of [{}, forged]) {
      const r = await fetch(origin + path, { headers });
      assert.equal(r.status, 401, path);
      assert.doesNotMatch(await r.text(), /Demo 074|Pacific hurricane season|rendered\/jobs/, path + ' leaks nothing');
    }
  const patch = await fetch(origin + '/api/v1/projects/' + projectId + '/wizard/steps/1', {
    method: 'PATCH', headers: { ...forged, origin, 'content-type': 'application/json' },
    body: '{"expectedRevision":2,"notes":"forged"}',
  });
  assert.equal(patch.status, 401);
  checks.push('wrong access: ' + adminPaths.length + ' admin pages redirect and ' + apiPaths.length + ' APIs + PATCH answer 401, with and without a forged cookie, without leaking demo data');

  assert.deepEqual(pageErrors, []);
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, screenshots: shots }, null, 2) + '\n');
  console.log('074 UI gate PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
  rmSync(root, { recursive: true, force: true });
}
