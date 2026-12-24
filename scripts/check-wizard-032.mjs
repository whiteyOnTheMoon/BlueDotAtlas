import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const origin = 'http://127.0.0.1:3132';
const browserOrigin = 'http://localhost:3132';
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH
) {
  throw new Error('032 refuses to run with real credentials or a non-CI database');
}
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(dbUrl.hostname) || dbUrl.pathname !== '/bda_test') {
  throw new Error('032 can only use the disposable local bda_test database');
}

const out = resolve('.tmp-wizard-032-qa');
mkdirSync(out, { recursive: true });
const server = spawn(
  'pnpm',
  ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', '3132'],
  { env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] },
);
let output = '';
server.stdout.on('data', (chunk) => { output = (output + String(chunk)).slice(-1200); });
server.stderr.on('data', (chunk) => { output = (output + String(chunk)).slice(-1200); });

async function send(path, options = {}) {
  const response = await fetch(origin + path, { redirect: 'manual', ...options });
  const text = await response.text();
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.doesNotMatch(text, /(?:postgresql:\/\/|node_modules|stack trace|Bearer |private-secret)/i);
  return { status: response.status, headers: response.headers, data: text ? JSON.parse(text) : null };
}
async function rejected(path, options, status, code) {
  const reply = await send(path, options);
  assert.equal(reply.status, status, path);
  assert.equal(reply.data?.error?.code, code, path);
}
async function query(text, args = []) {
  const db = openDatabase();
  try {
    return (await db.pool.query(text, args)).rows;
  } finally {
    await db.pool.end();
  }
}
async function loginBrowser(page) {
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
}

let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    if (server.exitCode !== null) throw new Error('Local production Next.js exited');
    try {
      if ((await fetch(origin + '/admin/login')).status === 200) {
        ready = true;
        break;
      }
    } catch { /* startup */ }
    await delay(500);
  }
  assert.ok(ready, 'Local production server was not ready');
  const missing = randomUUID();
  const wizardUrl = '/api/v1/projects/' + missing + '/wizard';
  const stepUrl = wizardUrl + '/steps/1';
  const patchBody = '{"expectedRevision":0,"notes":"anonymous"}';
  const csrfHeaders = { origin, 'content-type': 'application/json' };

  await rejected(wizardUrl, {}, 401, 'unauthorized');
  await rejected(stepUrl, { method: 'PATCH', headers: csrfHeaders, body: patchBody }, 401, 'unauthorized');
  for (const path of ['/admin/projects/' + missing + '/wizard', '/admin/projects/' + missing + '/studio/new-video']) {
    const response = await fetch(origin + path, { redirect: 'manual' });
    assert.ok([307, 308].includes(response.status), 'Anon wizard must redirect');
  }

  const login = await fetch(origin + '/api/auth/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }),
  });
  assert.equal(login.status, 303);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  assert.match(cookie, /^__Host-bda-session=/);
  const auth = { Cookie: cookie };
  const jsonHeaders = { ...auth, ...csrfHeaders };
  await rejected(wizardUrl, { headers: auth }, 404, 'not_found');
  await rejected(wizardUrl + '?debug=1', { headers: auth }, 400, 'invalid_input');
  await rejected('/api/v1/projects/bad/wizard', { headers: auth }, 400, 'invalid_input');
  await rejected(wizardUrl, { method: 'PATCH', headers: jsonHeaders, body: patchBody }, 405, 'method_not_allowed');
  await rejected(stepUrl, { method: 'GET', headers: auth }, 405, 'method_not_allowed');
  await rejected(stepUrl, { method: 'PATCH', headers: { ...auth, origin: 'https://elsewhere.invalid', 'content-type': 'application/json' }, body: patchBody }, 403, 'forbidden_origin');
  await rejected(stepUrl, { method: 'PATCH', headers: { ...auth, origin, 'content-type': 'text/plain' }, body: patchBody }, 415, 'unsupported_media_type');
  await rejected(stepUrl, { method: 'PATCH', headers: jsonHeaders, body: '{' }, 400, 'invalid_json');
  await rejected(stepUrl, { method: 'PATCH', headers: jsonHeaders, body: '{"expectedRevision":0,"status":"approved"}' }, 400, 'invalid_input');
  await rejected(stepUrl, { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ expectedRevision: 0, notes: 'x'.repeat(8200) }) }, 413, 'body_too_large');
  await rejected(wizardUrl + '/steps/8', { method: 'PATCH', headers: jsonHeaders, body: patchBody }, 400, 'invalid_input');

  const created = await send('/api/v1/projects', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ title: 'Synthetic blue ocean research' }),
  });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const base = '/api/v1/projects/' + id + '/wizard';
  const steps = await send(base, { headers: auth });
  assert.equal(steps.status, 200);
  assert.equal(steps.data.steps.length, 7);
  assert.deepEqual(steps.data.steps.map((x) => x.editRevision), [0, 0, 0, 0, 0, 0, 0]);

  const once = await send(base + '/steps/7', {
    method: 'PATCH', headers: jsonHeaders,
    body: JSON.stringify({ expectedRevision: 0, notes: 'Future film direction' }),
  });
  assert.equal(once.status, 200);
  assert.equal(once.data.editRevision, 1);
  await rejected(base + '/steps/7', {
    method: 'PATCH', headers: jsonHeaders,
    body: JSON.stringify({ expectedRevision: 0, notes: 'Outdated tab' }),
  }, 409, 'edit_conflict');
  const unchanged = await send(base, { headers: auth });
  assert.equal(unchanged.data.steps[6].notes, 'Future film direction');
  assert.equal(unchanged.data.steps[0].editRevision, 0);
  const submit = await send(base + '/steps/7', {
    method: 'PATCH', headers: jsonHeaders,
    body: JSON.stringify({ expectedRevision: 1, action: 'submit' }),
  });
  assert.equal(submit.status, 200);
  assert.equal(submit.data.reviewState, 'submitted');
  assert.equal(submit.data.editRevision, 2);
  const currentVersion = (await query('select id from project_versions where project_id=$1', [id]))[0].id;
  assert.equal((await query('select count(*)::int as n from render_jobs where project_version_id=$1', [currentVersion]))[0].n, 0);
  assert.equal((await query('select count(*)::int as n from approvals where project_version_id=$1', [currentVersion]))[0].n, 0);

  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await loginBrowser(page);
  await page.goto(browserOrigin + '/admin/projects/' + id);
  await page.getByRole('link', { name: 'Expert view' }).click();
  await page.waitForURL('**/studio/new-video');
  await page.getByText('Admin · Expert view').waitFor();
  // 069: previous/next and sidebar step changes are client-side (no full page reload).
  await page.evaluate(() => { window.__bdaNoReload = 'kept'; });
  const steps069 = ['new-video', 'news-sources', 'discover-topics', 'media-library', 'script-studio', 'voice-studio', 'video-production'];
  for (const slug of steps069.slice(1)) {
    await page.locator('nav[aria-label="Previous and next step"] a[rel="next"]').click();
    await page.waitForURL('**/studio/' + slug);
    await page.locator('a[aria-current="step"]').filter({ hasText: /./ }).waitFor();
  }
  assert.equal(await page.locator('a[rel="next"]').count(), 0, 'last step has no next link');
  await page.locator('a[rel="prev"]').click();
  await page.waitForURL('**/studio/voice-studio');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /Discover Topics/ }).click();
  await page.waitForURL('**/studio/discover-topics');
  await page.getByRole('heading', { name: 'Discover Topics' }).first().waitFor();
  await page.goBack();
  await page.waitForURL('**/studio/voice-studio');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /New Video/ }).click();
  await page.waitForURL('**/studio/new-video');
  assert.equal(await page.locator('a[rel="prev"]').count(), 0, 'first step has no previous link');
  assert.equal(await page.evaluate(() => window.__bdaNoReload), 'kept', 'step navigation must not reload the page');
  // 159: the notes editor, gate badges and checklist of the old studio are gone.
  for (const gone of ['#wizard-editor-notes', '[data-gate]', '.studio-save-indicator', '#render-blocked-reasons'])
    assert.equal(await page.locator(gone).count(), 0, gone + ' removed');
  // Unknown step: the not-found page only (soft 404; the admin loading boundary streams first).
  const badPage = await context.newPage();
  await badPage.goto(browserOrigin + '/admin/projects/' + id + '/studio/not-a-step');
  await badPage.getByRole('heading', { name: 'Page not found' }).waitFor();
  assert.equal(await badPage.getByText('Admin · Expert view').count(), 0, 'no studio shell on an unknown step');
  await badPage.goto(browserOrigin + '/admin/projects/' + id + '/produce/not-a-step');
  await badPage.getByRole('heading', { name: 'Page not found' }).waitFor();
  await badPage.close();
  // Old links lead to the production wizard (159).
  const legacyPage = await context.newPage();
  await legacyPage.goto(browserOrigin + '/admin/projects/' + id + '/wizard');
  await legacyPage.waitForURL('**/produce/topic');
  await legacyPage.getByText('Admin · Production wizard').waitFor();
  await legacyPage.close();
  await page.screenshot({ path: resolve(out, 'wizard-initial-1440-dark.png'), fullPage: true });

  // Roadmap 072: API failures leave the studio navigable and offer a next action.
  const wizardApi = '**/api/v1/projects/' + id + '/wizard';
  await page.route(wizardApi, (route) => route.fulfill({ status: 503, body: '{}' }));
  await page.reload();
  const loadState = page.locator('[data-ui-state="service_unavailable"]');
  await loadState.getByRole('heading', { name: 'The service is temporarily unavailable' }).waitFor();
  await loadState.getByText('Everything shown as saved is stored. Nothing was lost.').waitFor();
  assert.equal(await page.locator('nav[aria-label="Studio steps"] a').count(), 7, 'steps stay navigable');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /Script Studio/ }).click();
  await page.waitForURL('**/studio/script-studio');
  await page.unroute(wizardApi);
  await loadState.locator('[data-action="retry"]').click();
  await page.getByRole('heading', { name: 'Script Studio' }).first().waitFor();
  assert.equal(await page.locator('[data-ui-state="service_unavailable"]').count(), 0, 'state disappears after retry');
  await page.screenshot({ path: resolve(out, 'studio-error-states-1440-dark.png'), fullPage: true });
  // Component library page lists every state.
  await page.goto(browserOrigin + '/admin/ui-states');
  await page.getByRole('heading', { name: 'Error and empty states' }).waitFor();
  assert.equal(await page.locator('.ui-state-gallery [data-ui-state]').count(), 11);
  await page.screenshot({ path: resolve(out, 'ui-states-gallery-1440-dark.png'), fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  for (const path of ['/studio/new-video', '/produce/topic']) {
    await page.goto(browserOrigin + '/admin/projects/' + id + path);
    await page.locator('nav[aria-label="Studio steps"], nav[aria-label="Wizard steps"]').first().waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      true,
      path + ' must not overflow on mobile',
    );
  }
  await page.screenshot({ path: resolve(out, 'wizard-mobile-375-light.png'), fullPage: true });
  assert.deepEqual(pageErrors, []);
  await context.close();

  const projectVersions = await query('select id from project_versions where project_id=$1', [id]);
  assert.equal(projectVersions.length, 1);
  assert.equal((await query('select count(*)::int as n from render_jobs where project_version_id=$1', [projectVersions[0].id]))[0].n, 0);
  assert.equal((await query('select count(*)::int as n from approvals where project_version_id=$1', [projectVersions[0].id]))[0].n, 0);
  const audited = await query('select details::text as details from audit_events where project_id=$1', [id]);
  assert.doesNotMatch(JSON.stringify(audited), /Future film direction/);

  const logout = await fetch(origin + '/api/auth/logout', {
    method: 'POST', redirect: 'manual', headers: { ...auth, origin },
  });
  assert.equal(logout.status, 303);
  await rejected(base, { headers: auth }, 401, 'unauthorized');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({
    projectId: 'synthetic',
    stepCount: 7,
    result: 'PASS',
    simultaneousTabs: '409 without overwrite (API)',
    approvals: 0,
    renderJobs: 0,
    screenshots: 4,
    uiStates072: 'studio navigable on 503, retry recovers, 11 library states',
    cleanup159: 'notes editor, gate badges and render checklist removed; old links open the production wizard',
  }, null, 2) + '\n');
  console.log('032/072/159 wizard PASS: step notes API with 409 conflict and review submission, expert view navigation without reloads, unknown steps 404, old links to the production wizard, actionable error states, desktop/mobile Chrome and no jobs/approvals.');
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
