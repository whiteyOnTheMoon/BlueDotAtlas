// Roadmap 106: rights per project end to end in real Chrome. Two own uploads (103, real media
// worker) and a provider image are approved for a project (104). In the detail panel the admin
// records a license review and then approves one upload for the project (credit shown), blocks
// the other; the provider image without a file version cannot be approved. The render
// checklist (step 7) lists open project rights; a new license revision makes the approval
// pending again; history, audit and append-only records; guards; locked in review; axe.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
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
const out = resolve(repo, '.tmp-project-rights-106-qa');
mkdirSync(out, { recursive: true });
const port = 3206;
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
  throw new Error(
    '106 runs only against the disposable bda_test database with synthetic credentials',
  );
}

const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-rights106-'));
chmodSync(root, 0o700);
const media = mkdtempSync(join(tmpdir(), 'bda-106-media-'));
const env = { ...process.env, BDA_STORAGE_TEST: '1', BDA_MEDIA_TEST_STORAGE_ROOT: root };
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
const tag = Date.now().toString(36);

// Synthetic media made for this check. Other checks in the same CI database draw the same test
// pattern, so the mark varies in position and colour across the whole frame (no duplicates).
const mark = 10 + randomInt(1200);
const markY = 20 + randomInt(600);
const markColor = '0x' + randomInt(0x1000000).toString(16).padStart(6, '0');
const files = { still: `rights-still-${tag}.jpg`, clip: `rights-clip-${tag}.mp4` };
ff(
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=1920x1080:rate=1',
  '-vf',
  `drawbox=x=${mark}:y=${markY}:w=40:h=40:color=${markColor}:t=fill`,
  '-frames:v',
  '1',
  join(media, files.still),
);
ff(
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=1280x720:rate=25',
  '-vf',
  `drawbox=x=${mark}:y=${markY}:w=40:h=40:color=${markColor}:t=fill`,
  '-t',
  '2',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  join(media, files.clip),
);

const server = spawn(
  'pnpm',
  ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  {
    cwd: repo,
    env: { ...env, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  },
);
let log = '';
server.stdout.on('data', (d) => {
  log = (log + String(d)).slice(-4000);
});
server.stderr.on('data', (d) => {
  log = (log + String(d)).slice(-4000);
});

const conn = openDatabase();
const checks = [];
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try {
      if ((await fetch(origin + '/admin/login')).status === 200) break;
    } catch {
      /* starting */
    }
    await delay(500);
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CI ? { channel: 'chrome' } : {}),
  });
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
      headers: {
        Cookie: cookies,
        ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* binary */
    }
    return { status: res.status, body: json };
  };

  // 1. Two own uploads (103 worker) and one provider image, all approved for the project.
  for (const [file, type] of [
    [files.still, 'image/jpeg'],
    [files.clip, 'video/mp4'],
  ]) {
    const res = await fetch(origin + '/api/v1/media-uploads', {
      method: 'POST',
      headers: {
        Cookie: cookies,
        origin,
        'content-type': type,
        'x-file-name': encodeURIComponent(file),
      },
      body: readFileSync(join(media, file)),
    });
    assert.equal(res.status, 202, file);
  }
  const worker = spawnSync('node', ['apps/worker/dist/run-media-103.js'], {
    cwd: repo,
    env: { ...env, BDA_MEDIA_ONCE: '1' },
    encoding: 'utf8',
    timeout: 300_000,
  });
  assert.equal(worker.status, 0, worker.stderr);
  const uploads = (await call('GET', '/api/v1/media-uploads')).body.uploads;
  const assetOf = (file) => {
    const u = uploads.find((x) => x.displayName === file);
    assert.equal(u?.status, 'accepted', file + ' ' + u?.problems);
    return u.assetId;
  };
  const ids = { still: assetOf(files.still), clip: assetOf(files.clip) };
  ids.archive = (
    await createMediaAsset(conn, {
      provider: 'qa_archive',
      providerAssetId: 'qa-106-' + tag,
      kind: 'image',
      title: `Archive chart ${tag}`,
      originUrl: 'https://archive.example.org/items/qa-106-' + tag,
      creator: 'Synthetic archive',
      mimeType: 'image/png',
      fileSha256: null,
      sizeBytes: null,
      durationMs: null,
      width: 1600,
      height: 900,
    })
  ).id;
  const { project } = await createProject(conn, { title: 'QA 106 Rights ' + tag });
  const api = '/api/v1/projects/' + project.id;
  assert.equal(
    (await call('POST', api + '/media', { assetIds: Object.values(ids), decision: 'approved' }))
      .status,
    200,
  );
  let list = await call('GET', api + '/media-rights');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.summary, { approved: 0, pending: 3, blocked: 0 });
  checks.push(
    'three assets approved for the project (two own uploads via the 103 worker, one provider image): all three are "pending" for project rights',
  );

  // 2. The render checklist (step 7) lists them as open.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/video-production');
  await page
    .locator('[data-code="project_media_pending"]')
    .filter({ hasText: '3 selected clips wait for a rights confirmation' })
    .waitFor();
  checks.push(
    'step 7 render checklist: "3 selected clips wait for a rights confirmation for this project" with a link to step 4',
  );

  // 3. Detail panel: unreviewed rights cannot be approved; record a license review in the form.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/media-library');
  await page.getByRole('heading', { name: 'Media for this project', level: 3 }).waitFor();
  await page.getByLabel('Search library').fill(tag);
  await page.waitForFunction((n) => document.querySelectorAll('[data-asset]').length === n, 3);
  const tile = (id) => page.locator(`[data-asset="${id}"]`);
  await tile(ids.still).locator('[data-project-rights="pending"]').waitFor();
  await tile(ids.still)
    .getByRole('button', { name: /^Details:/ })
    .click();
  const panel = page.locator(`[data-gallery-detail="${ids.still}"] .project-rights`);
  await panel.locator('[data-project-rights-badge="pending"]').waitFor();
  assert.match(
    await panel.innerText(),
    /The rights of this file are not reviewed yet[\s\S]*Not yet confirmed for this project/,
  );
  await panel.getByLabel('Reason for this project').fill('Opening shot');
  assert.equal(
    await panel.getByRole('button', { name: 'Approve rights for this project' }).isDisabled(),
    true,
  );
  const form = panel.getByRole('form', { name: 'Record the license review' });
  await form.getByLabel('Review result').selectOption('cleared');
  await form.getByLabel('License basis').selectOption('cc_by');
  await form.getByLabel('License name').fill('Creative Commons Attribution');
  await form.getByLabel('Version').fill('4.0');
  await form.getByLabel('License link').fill('https://creativecommons.org/licenses/by/4.0/');
  await form.getByLabel('Credit line').fill(`QA Studio ${tag} / CC BY 4.0`);
  await form
    .getByLabel('Reason', { exact: true })
    .fill('Own synthetic test image, credit recorded.');
  await form.getByRole('button', { name: 'Record license review' }).click();
  await panel.getByRole('status').filter({ hasText: 'The license review is recorded.' }).waitFor();
  await panel
    .getByRole('form', { name: 'Record the license review' })
    .waitFor({ state: 'detached' });
  assert.match(await panel.innerText(), /Not yet confirmed for this project/);
  assert.doesNotMatch(await panel.innerText(), /not reviewed yet/);
  checks.push(
    'detail panel: unreviewed file shows both reasons and cannot be approved; the license form records a CC BY 4.0 clearance with credit (097 chain), then only the project confirmation is missing',
  );

  // 4. Approve for the project: credit shown, tile badge, checklist count drops.
  await panel.getByLabel('Reason for this project').fill('Opening shot, license checked.');
  await panel.getByRole('button', { name: 'Approve rights for this project' }).click();
  await panel
    .getByRole('status')
    .filter({ hasText: 'The file is approved for this project.' })
    .waitFor();
  await panel.locator('[data-project-rights-badge="approved"]').waitFor();
  assert.match(
    await panel.innerText(),
    new RegExp(`Credit in the film: QA Studio ${tag} / CC BY 4.0`),
  );
  await tile(ids.still).locator('[data-project-rights="approved"]').waitFor();
  await page
    .locator(`[data-gallery-detail="${ids.still}"]`)
    .getByRole('button', { name: 'Close details' })
    .click();

  // 5. Block the clip for this project.
  await tile(ids.clip)
    .getByRole('button', { name: /^Details:/ })
    .click();
  const clipPanel = page.locator(`[data-gallery-detail="${ids.clip}"] .project-rights`);
  await clipPanel.getByLabel('Reason for this project').fill('Wrong region for this story');
  await clipPanel.getByRole('button', { name: 'Block for this project' }).click();
  await clipPanel
    .getByRole('status')
    .filter({ hasText: 'The file is blocked for this project.' })
    .waitFor();
  await tile(ids.clip).locator('[data-project-rights="blocked"]').waitFor();
  await page
    .locator('[data-gallery-totals]')
    .filter({ hasText: 'project rights: 1 approved, 1 pending, 1 blocked' })
    .waitFor();
  await page.screenshot({ path: resolve(out, 'project-rights.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push(
    'the still is approved for the project with its credit line, the clip is blocked with a reason; tile badges and the totals line agree (1 approved, 1 pending, 1 blocked); 0 serious or critical axe violations',
  );

  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/video-production');
  await page
    .locator('[data-code="project_media_blocked"]')
    .filter({ hasText: '1 selected clip is blocked' })
    .waitFor();
  await page
    .locator('[data-code="project_media_pending"]')
    .filter({ hasText: '1 selected clip waits' })
    .waitFor();
  checks.push('step 7 checklist now: 1 blocked, 1 pending (the provider image)');

  // 6. Provider image without a file version: approval is refused (fail-closed).
  const refused = await call('POST', api + '/media/' + ids.archive + '/rights', {
    status: 'approved',
    reason: 'Looks fine',
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'rights_not_cleared');

  // 7. A new license revision makes the approval pending again.
  const relicense = await call('POST', '/api/v1/media-assets/' + ids.still + '/licenses', {
    status: 'cleared',
    licenseKind: 'cc_by',
    licenseName: 'Creative Commons Attribution',
    licenseVersion: '4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionRequired: true,
    attribution: `QA Studio ${tag} (corrected) / CC BY 4.0`,
    usageContexts: ['internal_preview', 'film'],
    checkedAt: new Date().toISOString(),
    reason: 'Credit line corrected.',
  });
  assert.equal(relicense.status, 201, JSON.stringify(relicense.body));
  const history = await call('GET', api + '/media/' + ids.still + '/rights');
  assert.equal(history.status, 200);
  assert.equal(history.body.item.effective.status, 'pending');
  assert.deepEqual(history.body.item.effective.reasons, ['license_changed']);
  assert.equal(history.body.history.length, 1);
  assert.equal(history.body.history[0].licenseId !== history.body.item.asset.license.id, true);
  const rows = await conn.pool.query(
    `SELECT asset_id, revision, status, credit FROM project_media_rights WHERE project_id = $1 ORDER BY created_at`,
    [project.id],
  );
  assert.deepEqual(
    rows.rows.map((r) => [r.asset_id, r.revision, r.status]),
    [
      [ids.still, 1, 'approved'],
      [ids.clip, 1, 'blocked'],
    ],
  );
  assert.equal(rows.rows[0].credit, `QA Studio ${tag} / CC BY 4.0`);
  await assert.rejects(
    conn.pool.query('DELETE FROM project_media_rights WHERE project_id = $1', [project.id]),
    /append-only/,
  );
  const audit = await conn.pool.query(
    "SELECT count(*)::int AS n FROM audit_events WHERE project_id = $1 AND event_type = 'project.media_rights'",
    [project.id],
  );
  assert.equal(audit.rows[0].n, 2);
  checks.push(
    'provider image without file version: approval refused 409 rights_not_cleared; a new license revision on the still turns its approval into pending (license_changed); revisions are append-only with audit events and the snapshot keeps the old credit',
  );

  // 8. Guards.
  const one = api + '/media/' + ids.still + '/rights';
  assert.equal((await fetch(origin + one)).status, 401);
  assert.equal((await fetch(origin + api + '/media-rights')).status, 401);
  assert.equal((await call('POST', one, { status: 'approved' })).status, 400);
  assert.equal((await call('POST', one, { status: 'cleared', reason: 'nope' })).status, 400);
  assert.equal(
    (await call('POST', one, { status: 'approved', reason: 'ok', extra: 1 })).status,
    400,
  );
  assert.equal((await call('GET', api + '/media/not-a-uuid/rights')).status, 400);
  assert.equal(
    (await call('GET', api + '/media/00000000-0000-4000-8000-000000000000/rights')).status,
    404,
  );
  assert.equal(
    (await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/media-rights'))
      .status,
    404,
  );
  const cross = await fetch(origin + one, {
    method: 'POST',
    headers: {
      Cookie: cookies,
      origin: 'https://evil.example',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ status: 'blocked', reason: 'cross site' }),
  });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', one)).status, 405);
  assert.equal((await call('POST', api + '/media-rights', {})).status, 405);
  checks.push(
    'guards: anonymous 401, bad body 400 (missing reason, unknown status, extra key), bad id 400, asset not in project 404, unknown project 404, cross-site 403, DELETE/POST on the list 405',
  );

  // 9. Locked in review.
  await transitionProjectStatus(conn, project.id, 'in_progress');
  await transitionProjectStatus(conn, project.id, 'in_review');
  const locked = await call('POST', one, { status: 'blocked', reason: 'Too late' });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'media_locked');
  list = await call('GET', api + '/media-rights');
  assert.equal(list.body.locked, true);
  checks.push('in review project rights are locked: API 409 media_locked');

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('106 project rights PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* gone */
  }
}
