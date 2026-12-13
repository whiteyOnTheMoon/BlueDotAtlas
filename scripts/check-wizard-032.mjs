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
async function savedRevision(page, number) {
  await page.getByText('Draft revision ' + number, { exact: true }).waitFor({ timeout: 15000 });
  await page.getByText('Saved to database', { exact: false }).waitFor({ timeout: 15000 });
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
  await page.getByRole('link', { name: 'Open seven-step studio' }).click();
  await page.waitForURL('**/studio/new-video');
  await page.getByRole('heading', { name: 'Video studio' }).waitFor();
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
  await page.getByRole('heading', { name: 'Discover Topics' }).waitFor();
  await page.goBack();
  await page.waitForURL('**/studio/voice-studio');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /New Video/ }).click();
  await page.waitForURL('**/studio/new-video');
  assert.equal(await page.locator('a[rel="prev"]').count(), 0, 'first step has no previous link');
  assert.equal(await page.evaluate(() => window.__bdaNoReload), 'kept', 'step navigation must not reload the page');
  // Unknown step: the not-found page only (soft 404; the admin loading boundary streams first).
  const badPage = await context.newPage();
  await badPage.goto(browserOrigin + '/admin/projects/' + id + '/studio/not-a-step');
  await badPage.getByRole('heading', { name: 'Page not found' }).waitFor();
  assert.equal(await badPage.getByRole('heading', { name: 'Video studio' }).count(), 0, 'no studio shell on an unknown step');
  await badPage.close();
  const legacyPage = await context.newPage();
  await legacyPage.goto(browserOrigin + '/admin/projects/' + id + '/wizard');
  await legacyPage.waitForURL('**/studio/new-video');
  await legacyPage.getByRole('heading', { name: 'Video studio' }).waitFor();
  await legacyPage.close();
  await page.getByRole('heading', { name: 'New Video' }).waitFor();
  await page.screenshot({ path: resolve(out, 'wizard-initial-1440-dark.png'), fullPage: true });

  // Roadmap 070: every missing prerequisite is named; drafts stay reachable.
  // Step 7 was filled and submitted through the API above; steps 1-6 are empty.
  const sidebar = page.locator('nav[aria-label="Studio steps"]');
  assert.equal(await sidebar.locator('[data-gate="missing"]').count(), 6, 'steps 1-6 miss input');
  assert.equal(await sidebar.locator('a').nth(6).locator('[data-gate="submitted"]').count(), 1);
  assert.equal(await sidebar.locator('a').count(), 7, 'gating never hides a step');
  await page.getByRole('heading', { name: 'Missing input for this step' }).waitFor();
  await page.getByText('Add the topic in the first line of the brief', { exact: true }).waitFor();
  const submitButton = page.getByRole('button', { name: 'Submit for editorial review' });
  assert.equal(await submitButton.isDisabled(), true);
  assert.equal(await submitButton.getAttribute('aria-describedby'), 'submit-blocked-reasons');
  assert.equal((await page.locator('#submit-blocked-reasons').innerText()).trim(), 'Write notes for this step first.');
  await page.getByText('Before render: 15 items are still missing.', { exact: false }).waitFor();
  await page.getByRole('link', { name: 'View render checklist' }).click();
  await page.waitForURL('**/studio/video-production');
  await page.getByRole('heading', { name: 'Render checklist' }).waitFor();
  const renderButton = page.getByRole('button', { name: 'Start render' });
  assert.equal(await renderButton.isDisabled(), true);
  // 071: a locked button must not look like an active primary button.
  const lockedStyle = await renderButton.evaluate((el) => {
    const css = getComputedStyle(el);
    return { border: css.borderTopStyle, background: css.backgroundColor, opacity: css.opacity };
  });
  assert.deepEqual(lockedStyle, { border: 'dashed', background: 'rgba(0, 0, 0, 0)', opacity: '1' });
  const reasons = page.locator('#render-blocked-reasons > li');
  assert.equal(await reasons.count(), 15, '6 inputs + 6 reviews + 3 approvals');
  assert.match(await reasons.first().innerText(), /^New Video: Add the topic in the first line of the brief/);
  assert.match(await reasons.nth(1).innerText(), /^News Sources: Add at least one source link/);
  assert.deepEqual(
    (await reasons.evaluateAll((items) => items.map((li) => li.dataset.code))).slice(-3),
    ['script_approval_missing', 'rights_approval_missing', 'render_approval_missing'],
  );
  await page.screenshot({ path: resolve(out, 'studio-render-checklist-1440-dark.png'), fullPage: true });
  await reasons.first().getByRole('link', { name: 'Go to step 1' }).click();
  await page.waitForURL('**/studio/new-video');
  await page.getByRole('heading', { name: 'New Video' }).waitFor();
  assert.equal(await page.evaluate(() => window.__bdaNoReload), 'kept', 'checklist links must not reload the page');

  await page.locator('#wizard-editor-notes').fill('First step - durable verified notes');
  await page.getByRole('heading', { name: 'Required input complete' }).waitFor();
  await savedRevision(page, 1);
  await sidebar.locator('a').first().locator('[data-gate="ready"]').waitFor();
  await page.getByText('Before render: 14 items are still missing.', { exact: false }).waitFor();
  assert.equal(await submitButton.isDisabled(), false, 'saved notes can be submitted');
  assert.equal(await page.locator('#submit-blocked-reasons').count(), 0);
  assert.equal((await query(
    'select draft->>\'editorNotes\' as notes from step_progress where project_version_id in (select id from project_versions where project_id=$1) and step_number=1',
    [id],
  ))[0].notes, 'First step - durable verified notes');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /News Sources/ }).click();
  await page.waitForURL('**/studio/news-sources');
  await page.locator('#wizard-editor-notes').fill('Second step - independent notes');
  await savedRevision(page, 1);
  // A draft without a link is saved (still reachable) but still marked as missing input.
  await page.getByText('Add at least one source link (https://…)', { exact: true }).waitFor();
  assert.equal(await sidebar.locator('a').nth(1).locator('[data-gate="missing"]').count(), 1);
  // 071: leaving right after typing saves first instead of asking (no dialog, no loss).
  const dialogs = [];
  const onDialog = (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); };
  page.on('dialog', onDialog);
  await page.locator('#wizard-editor-notes').fill('Saved on leave https://www.noaa.gov/news');
  await page.locator('.studio-save-indicator[data-save-state="unsaved"]').waitFor();
  await sidebar.getByRole('link', { name: /New Video/ }).click();
  await page.waitForURL('**/studio/new-video');
  page.off('dialog', onDialog);
  assert.deepEqual(dialogs, [], 'no confirmation needed when saving succeeds');
  assert.equal((await query(
    'select draft->>\'editorNotes\' as notes from step_progress where project_version_id in (select id from project_versions where project_id=$1) and step_number=2',
    [id],
  ))[0].notes, 'Saved on leave https://www.noaa.gov/news');
  await page.locator('.studio-save-indicator[data-save-state="saved"]').getByText('All changes saved').waitFor();
  await sidebar.getByRole('link', { name: /News Sources/ }).click();
  await page.waitForURL('**/studio/news-sources');
  assert.equal(await page.locator('#wizard-editor-notes').inputValue(), 'Saved on leave https://www.noaa.gov/news');
  await sidebar.getByRole('link', { name: /New Video/ }).click();
  await page.waitForURL('**/studio/new-video');
  await page.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /New Video/ }).click();
  await page.waitForURL('**/studio/new-video');
  assert.equal(await page.locator('#wizard-editor-notes').inputValue(), 'First step - durable verified notes');
  await page.reload();
  await page.getByRole('heading', { name: 'New Video' }).waitFor();
  assert.equal(await page.locator('#wizard-editor-notes').inputValue(), 'First step - durable verified notes');
  await page.screenshot({ path: resolve(out, 'wizard-restored-1440-dark.png'), fullPage: true });

  // A second real tab captures revision 1 before tab A edits: B must lose CAS.
  const secondTab = await context.newPage();
  await secondTab.goto(browserOrigin + '/admin/projects/' + id + '/studio/new-video');
  await secondTab.getByRole('heading', { name: 'New Video' }).waitFor();
  await page.locator('#wizard-editor-notes').fill('New notes from browser tab A');
  await savedRevision(page, 2);
  await secondTab.locator('#wizard-editor-notes').fill('Conflicting unsaved text from browser tab B');
  await secondTab.getByText('Save conflict', { exact: false }).waitFor({ timeout: 15000 });
  assert.equal(
    await secondTab.locator('#wizard-editor-notes').inputValue(),
    'Conflicting unsaved text from browser tab B',
    'Local text must be retained on CAS conflict',
  );
  const committed = await send(base, { headers: auth });
  assert.equal(committed.data.steps[0].notes, 'New notes from browser tab A');
  await secondTab.screenshot({ path: resolve(out, 'wizard-two-tab-conflict-1440-dark.png'), fullPage: true });
  secondTab.once('dialog', (dialog) => dialog.accept());
  await secondTab.getByRole('button', { name: 'Discard and reload stored version' }).click();
  await secondTab.getByText('Draft revision 2', { exact: true }).waitFor();
  assert.equal(await secondTab.locator('#wizard-editor-notes').inputValue(), 'New notes from browser tab A');
  await secondTab.close();

  await page.getByRole('button', { name: 'Submit for editorial review' }).click();
  await page.getByText('Submitted · not approved').waitFor();
  // 071: the confirmation (review request) is kept as a version automatically.
  await page.getByRole('heading', { name: 'Versions (1)' }).waitFor();
  await page.locator('.step-version-list li').first().getByText(/Revision 3 · Submitted for review/).waitFor();
  assert.equal((await query('select count(*)::int as n from approvals where project_version_id=$1', [currentVersion]))[0].n, 0);
  await page.locator('#wizard-editor-notes').fill('Revised after review submission');
  await savedRevision(page, 4);
  await page.getByText('Editorial draft').waitFor();
  await page.getByRole('button', { name: 'Save as version' }).click();
  await page.getByRole('heading', { name: 'Versions (2)' }).waitFor();
  await savedRevision(page, 5);
  assert.equal(await page.getByRole('button', { name: 'Save as version' }).isDisabled(), true);
  await page.getByText('This text is already kept as a version.', { exact: true }).waitFor();
  await page.close();

  // Close/reopen: only confirmed persisted notes are guaranteed; never rely on localStorage.
  const reopened = await context.newPage();
  await reopened.goto(browserOrigin + '/admin/projects/' + id + '/wizard');
  await reopened.waitForURL('**/studio/new-video');
  await reopened.getByRole('heading', { name: 'New Video' }).waitFor();
  assert.equal(await reopened.locator('#wizard-editor-notes').inputValue(), 'Revised after review submission');
  // 071 acceptance: after reload the last saved state, its revision and versions are visible.
  await reopened.getByText(/Saved to database · revision 5 · /).waitFor();
  await reopened.locator('.studio-save-indicator[data-save-state="saved"]').getByText(/Last saved/).waitFor();
  await reopened.getByRole('heading', { name: 'Versions (2)' }).waitFor();
  await reopened.getByRole('button', { name: 'Restore revision 3' }).click();
  assert.equal(await reopened.locator('#wizard-editor-notes').inputValue(), 'New notes from browser tab A');
  await savedRevision(reopened, 6);
  await reopened.reload();
  await reopened.getByRole('heading', { name: 'New Video' }).waitFor();
  assert.equal(await reopened.locator('#wizard-editor-notes').inputValue(), 'New notes from browser tab A');
  await reopened.getByText(/Saved to database · revision 6 · /).waitFor();

  // Roadmap 072: API failures leave the studio navigable and offer a next action.
  const wizardApi = '**/api/v1/projects/' + id + '/wizard';
  await reopened.route(wizardApi, (route) => route.fulfill({ status: 503, body: '{}' }));
  await reopened.reload();
  const loadState = reopened.locator('[data-ui-state="service_unavailable"]');
  await loadState.getByRole('heading', { name: 'The service is temporarily unavailable' }).waitFor();
  await loadState.getByText('Everything shown as saved is stored. Nothing was lost.').waitFor();
  assert.equal(await reopened.locator('nav[aria-label="Studio steps"] a').count(), 7, 'steps stay navigable');
  await reopened.locator('nav[aria-label="Studio steps"]').getByRole('link', { name: /Script Studio/ }).click();
  await reopened.waitForURL('**/studio/script-studio');
  await reopened.unroute(wizardApi);
  await loadState.locator('[data-action="retry"]').click();
  await reopened.getByRole('heading', { name: 'Script Studio' }).waitFor();
  assert.equal(await reopened.locator('[data-ui-state]').count(), 0, 'state disappears after retry');
  // An expired session while saving: the editor offers sign-in, the sidebar still works.
  const stepApi = '**/api/v1/projects/' + id + '/wizard/steps/5';
  await reopened.route(stepApi, (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 401, body: '{}' }) : route.continue());
  await reopened.locator('#wizard-editor-notes').fill('Typed while signed out');
  const sessionState = reopened.locator('[data-ui-state="session_expired"]');
  await sessionState.getByRole('heading', { name: 'Your admin session has expired' }).waitFor();
  assert.equal(await sessionState.getByRole('link', { name: 'Sign in again' }).getAttribute('href'), '/admin/login');
  assert.equal(await reopened.locator('#wizard-editor-notes').inputValue(), 'Typed while signed out', 'local text kept');
  await reopened.locator('.studio-save-indicator[data-save-state="error"]').waitFor();
  await reopened.unroute(stepApi);
  await sessionState.getByRole('button', { name: 'Retry autosave' }).click();
  await savedRevision(reopened, 1);
  await reopened.screenshot({ path: resolve(out, 'studio-error-states-1440-dark.png'), fullPage: true });
  // Component library page lists every state.
  await reopened.goto(browserOrigin + '/admin/ui-states');
  await reopened.getByRole('heading', { name: 'Error and empty states' }).waitFor();
  assert.equal(await reopened.locator('.ui-state-gallery [data-ui-state]').count(), 11);
  await reopened.screenshot({ path: resolve(out, 'ui-states-gallery-1440-dark.png'), fullPage: true });
  await reopened.goto(browserOrigin + '/admin/projects/' + id + '/studio/new-video');
  await reopened.getByRole('heading', { name: 'New Video' }).waitFor();
  const allSteps = await reopened.locator('nav[aria-label="Studio steps"] a').count();
  assert.equal(allSteps, 7);
  await reopened.screenshot({ path: resolve(out, 'wizard-reopened-1440-dark.png'), fullPage: true });

  await reopened.setViewportSize({ width: 375, height: 812 });
  await reopened.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await reopened.reload();
  await reopened.getByRole('heading', { name: 'New Video' }).waitFor();
  assert.equal(
    await reopened.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true,
    'Mobile wizard must not overflow',
  );
  await reopened.screenshot({ path: resolve(out, 'wizard-mobile-375-light.png'), fullPage: true });
  assert.deepEqual(pageErrors, []);
  await context.close();

  const projectVersions = await query('select id from project_versions where project_id=$1', [id]);
  assert.equal(projectVersions.length, 1);
  assert.equal((await query('select count(*)::int as n from step_progress where project_version_id=$1', [projectVersions[0].id]))[0].n, 7);
  assert.equal((await query('select count(*)::int as n from render_jobs where project_version_id=$1', [projectVersions[0].id]))[0].n, 0);
  assert.equal((await query('select count(*)::int as n from approvals where project_version_id=$1', [projectVersions[0].id]))[0].n, 0);
  const audited = await query('select details::text as details from audit_events where project_id=$1', [id]);
  assert.doesNotMatch(JSON.stringify(audited), /First step - durable verified notes|New notes from browser tab A/);

  const logout = await fetch(origin + '/api/auth/logout', {
    method: 'POST', redirect: 'manual', headers: { ...auth, origin },
  });
  assert.equal(logout.status, 303);
  await rejected(base, { headers: auth }, 401, 'unauthorized');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({
    projectId: 'synthetic',
    stepCount: 7,
    result: 'PASS',
    savedAfterBrowserRestart: true,
    simultaneousTabs: '409 without overwrite',
    approvals: 0,
    renderJobs: 0,
    screenshots: 8,
    uiStates072: 'studio navigable on 503, retry recovers, 401 offers sign-in and keeps text, 11 library states',
    autosave071: 'save before leave without dialog, versions kept and restored, last saved state after reload',
    gating070: '15 render blockers listed, buttons disabled with reasons, no step hidden',
  }, null, 2) + '\n');
  console.log('032/070/071/072 wizard PASS: actionable error states, autosave status, save-before-leave, versions and restore, step gating with reasons, persisted seven step notes, close/reopen, 409 two-tab conflict, review submission only, desktop/mobile Chrome and no jobs/approvals.');
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
