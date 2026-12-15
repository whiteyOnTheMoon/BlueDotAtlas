// Roadmap 130: the binding project lifecycle over HTTP against the real web server. A new
// project starts "created"; every move is checked on the server against real facts (topic,
// script approval, …). The acceptance case: "topic selected" → "published" is refused (409)
// even though the client asks for it. Back moves need a reason, parallel tabs get a conflict,
// archive is terminal, moves are append-only and audited, and the project status that locks
// editing follows the stage.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { applyScriptEdit } from '../packages/core/dist/script-editor.js';
import { createProject, openDatabase, recordScriptApproval, saveScriptVersion } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-project-lifecycle-130-qa');
mkdirSync(out, { recursive: true });
const port = 3230;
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
  throw new Error('130 runs only against the disposable bda_test database with synthetic credentials');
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
const example = JSON.parse(readFileSync(resolve(repo, 'docs/editorial/script.v1.example.json'), 'utf8'));
const SNAP_HASH = '7'.repeat(64);

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }

  browser = await chromium.launch({ headless: true, ...(process.env.CI ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext();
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
  const blockers = (r) => r.body.error.details.blockers.map((b) => b.code);

  // 1. A new project starts "created"; only "topic selected" and "archived" are possible.
  const { project } = await createProject(conn, { title: 'QA 130 Lifecycle ' + tag });
  const api = '/api/v1/projects/' + project.id + '/lifecycle';
  let r = await call('GET', api);
  assert.equal(r.status, 200);
  assert.equal(r.body.version, 'project-lifecycle-130-v1');
  assert.equal(r.body.stage, 'created');
  assert.equal(r.body.projectStatus, 'draft');
  assert.deepEqual(r.body.moves.map((m) => m.to), ['topic_selected', 'archived']);
  r = await call('POST', api, { to: 'topic_selected', expectedStage: 'created' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'transition_refused');
  assert.deepEqual(blockers(r), ['topic_missing']);
  checks.push('a new project is "created" (status draft) with two possible moves; "topic selected" without a topic is refused (409 topic_missing)');

  // 2. With a topic snapshot the move succeeds; the acceptance jump to "published" is refused.
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
     VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), SNAP_HASH],
  );
  r = await call('POST', api, { to: 'topic_selected', expectedStage: 'created' });
  assert.equal(r.status, 201);
  assert.equal(r.body.stage, 'topic_selected');
  assert.equal(r.body.projectStatus, 'in_progress');
  for (const to of ['published', 'approved', 'in_review', 'rendered', 'voice_approved']) {
    r = await call('POST', api, { to, expectedStage: 'topic_selected' });
    assert.equal(r.status, 409, to);
    assert.deepEqual(blockers(r), ['transition_not_allowed'], to);
  }
  r = await call('GET', api);
  assert.equal(r.body.stage, 'topic_selected');
  assert.equal(r.body.history.length, 1);
  checks.push('acceptance: "topic selected" → "published" (and → approved, in review, rendered, voice approved) is refused on the server with 409 transition_not_allowed; the stage and history stay unchanged');

  // 3. An approved script opens "script approved"; the voice is still missing.
  r = await call('POST', api, { to: 'script_approved', expectedStage: 'topic_selected' });
  assert.deepEqual(blockers(r), ['script_not_approved']);
  let doc = { ...structuredClone(example), projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH } };
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: null, origin: 'manual' });
  for (const s of doc.sections) doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' });
  await recordScriptApproval(conn, project.id, { scriptVersion: 2, decision: 'approved', blockers: [] });
  r = await call('POST', api, { to: 'script_approved', expectedStage: 'topic_selected' });
  assert.equal(r.status, 201);
  assert.equal(r.body.health.status, 'ok');
  assert.deepEqual(r.body.moves.find((m) => m.to === 'voice_approved').blockers.map((b) => b.code), ['voice_not_approved']);
  r = await call('POST', api, { to: 'voice_approved', expectedStage: 'script_approved' });
  assert.deepEqual(blockers(r), ['voice_not_approved']);
  checks.push('with an approved script the project moves to "script approved"; "voice approved" stays refused (409 voice_not_approved) and the blocker is listed in the moves');

  // 4. A second tab that still sees "topic selected" gets a conflict instead of a silent move.
  r = await call('POST', api, { to: 'script_approved', expectedStage: 'topic_selected' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'lifecycle_conflict');
  assert.equal(r.body.error.details.currentStage, 'script_approved');
  checks.push('a move based on an old stage is refused (409 lifecycle_conflict, current stage named)');

  // 5. The script changes: stale health with a suggestion; back move needs a reason.
  doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: doc.sections[0].id });
  await saveScriptVersion(conn, project.id, { document: doc, parentVersion: 2, origin: 'edited' });
  r = await call('GET', api);
  assert.equal(r.body.health.status, 'stale');
  assert.equal(r.body.health.suggestedBack, 'topic_selected');
  assert.deepEqual(r.body.health.reasons.map((x) => x.code), ['script_not_approved']);
  r = await call('POST', api, { to: 'topic_selected', expectedStage: 'script_approved' });
  assert.deepEqual(blockers(r), ['reason_required']);
  r = await call('POST', api, { to: 'topic_selected', expectedStage: 'script_approved', reason: 'Hook reopened after the review' });
  assert.equal(r.status, 201);
  assert.equal(r.body.history[0].kind, 'back');
  checks.push('after a script change the stage is shown as stale with the suggested back move; the back move needs a reason (10–500 characters) and is recorded as "back"');

  // 6. Archive is terminal; the project status follows.
  r = await call('POST', api, { to: 'archived', expectedStage: 'topic_selected', reason: 'Topic dropped by the editor' });
  assert.equal(r.status, 201);
  assert.equal(r.body.projectStatus, 'archived');
  assert.deepEqual(r.body.moves, []);
  r = await call('POST', api, { to: 'topic_selected', expectedStage: 'archived', reason: 'Bring the project back' });
  assert.deepEqual(blockers(r), ['transition_not_allowed']);
  checks.push('archive needs a reason, sets the project status to archived and is terminal');

  // 7. Guards.
  assert.equal((await call('POST', api, { to: 'nowhere', expectedStage: 'archived' })).body.error.details.field, 'to');
  assert.equal((await call('POST', api, { to: 'archived' })).body.error.details.field, 'expectedStage');
  assert.equal((await call('POST', api, { to: 'archived', expectedStage: 'archived', extra: 1 })).body.error.details.field, 'extra');
  assert.equal((await call('POST', api, { to: 'archived', expectedStage: 'archived', reason: 'x'.repeat(501) })).status, 400);
  assert.equal((await call('GET', api + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/lifecycle')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/00000000-0000-4000-8000-000000000000/lifecycle')).status, 404);
  assert.equal((await fetch(origin + api)).status, 401);
  const cross = await fetch(origin + api, { method: 'POST', headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ to: 'archived', expectedStage: 'archived' }) });
  assert.equal(cross.status, 403);
  assert.equal((await call('DELETE', api)).status, 405);
  assert.equal((await call('PATCH', api, {})).status, 405);
  checks.push('guards: unknown stage, missing expectedStage, extra field, too long reason 400 with the field; bad query or id 400; unknown project 404; anonymous 401; cross-site 403; wrong methods 405');

  // 8. Append-only and audited.
  await assert.rejects(conn.pool.query('DELETE FROM project_lifecycle_events WHERE project_id = $1', [project.id]), /append-only/);
  await assert.rejects(conn.pool.query(`UPDATE project_lifecycle_events SET to_stage = 'published' WHERE project_id = $1`, [project.id]), /append-only/);
  const audit = await conn.pool.query(`SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1 AND event_type = 'project.lifecycle_moved'`, [project.id]);
  assert.equal(audit.rows[0].n, 4);
  r = await call('GET', api);
  assert.deepEqual(r.body.history.map((e) => e.from + '>' + e.to), ['topic_selected>archived', 'script_approved>topic_selected', 'topic_selected>script_approved', 'created>topic_selected']);
  checks.push('four moves, append-only (UPDATE and DELETE refused) and audited (project.lifecycle_moved), history newest first');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('130 project lifecycle PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  await conn.pool.end();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
