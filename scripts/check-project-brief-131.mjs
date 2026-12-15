// Roadmap 131: studio step 1 "New Video" in real Chrome. "+ Create New Video" on the dashboard
// takes the title, language, target length and note; the project is visible at once (no
// render job, no lifecycle move) and its basics are still there after a reload. Step 1 edits
// them as revisions and shows the real lifecycle (130): blocked moves with their reason, a move
// once its fact holds, archive with a reason, then the basics are locked. axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-project-brief-131-qa');
mkdirSync(out, { recursive: true });
const port = 3231;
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
  throw new Error('131 runs only against the disposable bda_test database with synthetic credentials');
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
const tag = Date.now().toString(36);
const SNAP_HASH = '6'.repeat(64);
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
  const axeCheck = async () => {
    await page.addScriptTag({ path: axePath });
    return page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
    });
  };

  // 1. "+ Create New Video" with language, target length and note.
  const title = 'QA 131 Arctic sea ice ' + tag;
  await page.locator('#dashboard-new-title').fill(title);
  await page.locator('#dashboard-new-language').selectOption('de');
  await page.locator('#dashboard-new-minutes').fill('12');
  await page.locator('#dashboard-new-note').fill('Long form with sea-ice maps');
  assert.deepEqual(await axeCheck(), []);
  await page.getByRole('button', { name: '+ Create New Video', exact: true }).click();
  await page.waitForURL(/\/admin\/projects\/[a-f0-9-]{36}$/);
  await page.getByRole('heading', { name: title }).waitFor();
  const id = page.url().split('/').at(-1);
  const counts = async () => (await conn.pool.query(
    `SELECT (SELECT count(*)::int FROM render_jobs j JOIN project_versions v ON v.id = j.project_version_id WHERE v.project_id = $1) AS jobs,
            (SELECT count(*)::int FROM project_lifecycle_events WHERE project_id = $1) AS moves,
            (SELECT count(*)::int FROM project_briefs WHERE project_id = $1) AS briefs`, [id])).rows[0];
  assert.deepEqual(await counts(), { jobs: 0, moves: 0, briefs: 1 });
  await page.goto(browserOrigin + '/admin');
  await page.locator(`[data-project-id="${id}"]`).getByText(title, { exact: true }).waitFor();
  checks.push('"+ Create New Video" with title, language German, 12 minutes and a note: the project page and its dashboard card appear at once; brief revision 1, 0 render jobs, 0 lifecycle moves; 0 serious or critical axe violations on the dashboard');

  // 2. Step 1 shows the basics; they are still there after a reload.
  const step1 = browserOrigin + '/admin/projects/' + id + '/studio/new-video';
  await page.goto(step1);
  const basics = page.locator('.project-basics');
  await basics.locator('form[data-brief-revision="1"]').waitFor();
  const values = async () => ({
    title: await page.locator('#basics-title').inputValue(),
    language: await page.locator('#basics-language').inputValue(),
    minutes: await page.locator('#basics-minutes').inputValue(),
    note: await page.locator('#basics-note').inputValue(),
  });
  assert.deepEqual(await values(), { title, language: 'de', minutes: '12', note: 'Long form with sea-ice maps' });
  await page.reload();
  await basics.locator('form[data-brief-revision="1"]').waitFor();
  assert.deepEqual(await values(), { title, language: 'de', minutes: '12', note: 'Long form with sea-ice maps' });
  checks.push('acceptance: studio step 1 shows title, language, target length and note, and after a reload they are unchanged (revision 1)');

  // 3. Edit as a new revision: French, no target; the studio header follows the new title.
  await page.locator('#basics-title').fill(title + ' (FR)');
  await page.locator('#basics-language').selectOption('fr');
  await page.locator('#basics-minutes').fill('');
  await page.getByRole('button', { name: 'Save project basics' }).click();
  await basics.getByText('Project basics saved (revision 2).').waitFor();
  await page.getByRole('heading', { level: 2, name: title + ' (FR)' }).waitFor();
  await page.reload();
  await basics.locator('form[data-brief-revision="2"]').waitFor();
  assert.deepEqual(await values(), { title: title + ' (FR)', language: 'fr', minutes: '', note: 'Long form with sea-ice maps' });
  const stale = await call('POST', '/api/v1/projects/' + id + '/brief', { title, language: 'en', targetMinutes: null, note: null, expectedRevision: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'brief_conflict');
  assert.equal(stale.body.error.details.currentRevision, 2);
  checks.push('editing in step 1 saves revision 2 (title, French, no target), the studio heading follows without a reload, a reload keeps it; a change on revision 1 is refused (409 brief_conflict)');

  // 4. The real lifecycle: blocked move with its reason, then the move once the topic exists.
  const life = page.locator('.lifecycle');
  await page.locator('.lifecycle[data-lifecycle-stage="created"]').waitFor();
  const toTopic = life.getByRole('button', { name: 'Move to Topic selected' });
  assert.equal(await toTopic.isDisabled(), true);
  await life.getByText('No topic is selected').waitFor();
  assert.equal(await life.getByRole('button', { name: 'Archive project' }).isDisabled(), true);
  await page.screenshot({ path: resolve(out, 'step1-created-1280.png'), fullPage: true });
  assert.deepEqual(await axeCheck(), []);
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [id, 'c-' + randomUUID(), SNAP_HASH],
  );
  await page.reload();
  await page.locator('.lifecycle[data-lifecycle-stage="created"]').waitFor();
  await life.getByRole('button', { name: 'Move to Topic selected' }).click();
  await page.locator('.lifecycle[data-lifecycle-stage="topic_selected"]').waitFor();
  await page.getByText('The project is now “Topic selected”.').waitFor();
  await life.getByRole('button', { name: 'Move to Script approved' }).waitFor();
  assert.equal(await life.getByRole('button', { name: 'Move to Script approved' }).isDisabled(), true);
  await life.getByText('The current script version is not approved').waitFor();
  checks.push('step 1 shows the real lifecycle: "Created" with "Move to Topic selected" disabled and its reason ("No topic is selected"); once a topic snapshot exists the move works and "Script approved" is blocked with its reason; 0 serious or critical axe violations');

  // 5. Archive with a reason; then the basics are locked.
  await page.locator('#lifecycle-reason').fill('Topic dropped by the editor');
  await life.getByRole('button', { name: 'Archive project' }).click();
  await page.locator('.lifecycle[data-lifecycle-stage="archived"]').waitFor();
  await life.getByText('No further moves: the project is archived.').waitFor();
  await page.reload();
  await page.locator('.lifecycle[data-lifecycle-stage="archived"]').waitFor();
  assert.equal(await page.locator('#basics-title').isDisabled(), true);
  const late = await call('POST', '/api/v1/projects/' + id + '/brief', { title, language: 'en', targetMinutes: null, note: null, expectedRevision: 2 });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'project_locked');
  await page.screenshot({ path: resolve(out, 'step1-archived-1280.png'), fullPage: true });
  checks.push('archive with a reason from step 1: stage "Archived", no further moves; the basics are disabled and the API refuses changes (409 project_locked)');

  // 6. Guards on the create and basics API.
  const api = '/api/v1/projects/' + id + '/brief';
  for (const [body, field] of [
    [{ title: 'x', language: 'xx' }, 'language'],
    [{ title: 'x', targetMinutes: 0 }, 'targetMinutes'],
    [{ title: 'x', note: 'n'.repeat(2001) }, 'note'],
    [{ title: 'x', status: 'approved' }, 'status'],
    [{ title: ' ' }, 'title'],
  ]) {
    const r = await call('POST', '/api/v1/projects', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.error.details.field, field);
  }
  assert.equal((await call('POST', api, { title: 'x', language: 'en' })).body.error.details.field, 'expectedRevision');
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/brief')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/brief')).status, 404);
  assert.equal((await fetch(origin + api)).status, 401);
  const cross = await fetch(origin + api, { method: 'POST', headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  checks.push('guards: unknown language, target 0, too long note, extra field, empty title 400 with the field; missing expectedRevision 400; bad query or id 400; unknown project 404; anonymous 401; cross-site 403; wrong method 405');

  // 7. Append-only and audited.
  await assert.rejects(conn.pool.query('DELETE FROM project_briefs WHERE project_id = $1', [id]), /append-only/);
  const audit = await conn.pool.query(`SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1 AND event_type = 'project.brief_changed'`, [id]);
  assert.equal(audit.rows[0].n, 1);
  checks.push('brief revisions are append-only and changes audited (project.brief_changed)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('131 new video step PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
