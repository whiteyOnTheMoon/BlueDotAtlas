// Roadmap 114: outline from the frozen research brief, against the production build.
// 0. No snapshot, no outline. 1. Deterministic draft: every chapter has a purpose and claims.
// 2. Manual edits are versioned and checked. 3. LLM outline through the 113 adapter with a
// local stand-in endpoint (no network, no cost): approval rule, traceable generation.
// 4. Invented claims are flagged, garbage is refused. 5. Guards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createProject, openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-outline-114-qa');
mkdirSync(out, { recursive: true });
const port = 3214;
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
  throw new Error('114 runs only against the disposable bda_test database with synthetic credentials');
}

// A local stand-in for the Gemini endpoint: no network, no cost. Answers are set per test.
let modelAnswer = '';
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 }, modelVersion: 'fake-gemini-114' }));
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const llmEnv = {
  BDA_LLM_PROVIDER: 'gemini',
  BDA_LLM_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'SYNTHETIC-not-a-key',
  // Deliberately high synthetic price so the 1 EUR approval rule is exercised.
  BDA_LLM_PRICE_INPUT_USD_PER_M: '1',
  BDA_LLM_PRICE_OUTPUT_USD_PER_M: '500',
  BDA_LLM_API_BASE: `http://127.0.0.1:${fake.address().port}/v1beta`,
};

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...process.env, ...llmEnv, NODE_ENV: 'production', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });
server.stderr.on('data', (d) => { log = (log + String(d)).slice(-4000); });

const conn = openDatabase();
const checks = [];

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext();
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
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const fact = (claimId, statement, keyFigure = false) => ({ claimId, statement, figure: null, keyFigure, verdict: 'confirmed', when: 'on 1 May 2026', caveats: [], sources: [] });
  const brief = {
    schema: 'research-brief.v1', version: 'brief-093-v1',
    topic: { key: 'c-x', title: 'Storm Synth', category: null, categoryLabel: null, places: [], point: null, score: 80, recommendation: 'go' },
    situation: 'A synthetic storm intensified rapidly.', chronology: [],
    facts: [fact('c1', 'Winds rose by 100 km/h within a day.', true), fact('c2', 'The storm made landfall on 2 May.'), fact('c3', 'Warm ocean water fuels the storm.'), fact('c4', 'Rainfall reached 300 mm.'), fact('c5', 'The storm formed on 29 April.')],
    uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }], notUsed: [], sources: [],
    visualIdeas: [{ type: 'map', idea: 'Track map', claimId: null }],
    dramaturgy: [{ beat: 'hook', text: '', claimIds: ['c1'] }, { beat: 'evidence', text: '', claimIds: ['c2', 'c4', 'c5'] }, { beat: 'uncertainty', text: '', claimIds: ['u1'] }],
    dataStand: [], readiness: { ready: true, issues: [] },
  };
  const { project } = await createProject(conn, { title: 'Outline 114 check ' + Date.now().toString(36) });
  const path = '/api/v1/projects/' + project.id + '/outline';

  // 0. Without a snapshot there is nothing to outline.
  assert.equal((await fetch(origin + path)).status, 401);
  const none = await call('POST', path + '/draft', { parentVersion: null });
  assert.equal(none.status, 409);
  assert.equal(none.body.error.code, 'no_snapshot');
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '7'.repeat(64)],
  );

  // 1. Deterministic draft: every chapter has a purpose and claims of the snapshot.
  const drafted = await call('POST', path + '/draft', { parentVersion: null });
  assert.equal(drafted.status, 201, drafted.text);
  const o1 = drafted.body.outline;
  assert.equal(o1.origin, 'drafted');
  assert.equal(o1.checkOk, true, JSON.stringify(o1.check.issues));
  for (const ch of o1.outline.chapters) {
    assert.ok(ch.purpose);
    if (ch.section !== 'conclusion') assert.ok(ch.claimIds.length, ch.id);
  }
  checks.push(`draft from the frozen brief: ${o1.outline.chapters.length} chapters, each with purpose and claims (${o1.check.plan.format})`);

  // 2. Manual edit with an invented claim is saved but flagged; stale saves conflict.
  const edited = structuredClone(o1.outline);
  edited.chapters[0].claimIds = ['c1', 'invented-9'];
  const v2 = await call('POST', path, { outline: edited, parentVersion: 1 });
  assert.equal(v2.status, 201);
  assert.equal(v2.body.outline.checkOk, false);
  assert.ok(v2.body.outline.check.issues.some((i) => i.code === 'unknown_claim'));
  assert.equal((await call('POST', path, { outline: o1.outline, parentVersion: 1 })).status, 409);
  checks.push('manual edit stored as version 2 and flagged (unknown_claim); stale parent 409');

  // 3. LLM outline through the 113 adapter (local fake endpoint): approval rule, then success.
  modelAnswer = JSON.stringify({ title: 'Storm Synth', chapters: [
    { id: 'm-hook', section: 'hook', title: 'Overnight', purpose: 'Open on the jump in wind speed.', thesis: 'It changed fast.', claimIds: ['c1'], keyPoints: [], visualOptions: [{ type: 'chart', idea: 'Wind speed rising', claimId: 'c1' }] },
    { id: 'm-context', section: 'context', title: 'Where', purpose: 'Place and season.', thesis: 'Formed late April.', claimIds: ['c5'], keyPoints: [], visualOptions: [] },
    { id: 'm-event', section: 'event', title: 'Landfall', purpose: 'What happened, in order.', thesis: 'It hit on 2 May.', claimIds: ['c2', 'c4'], keyPoints: [], visualOptions: [] },
    { id: 'm-science', section: 'science', title: 'Fuel', purpose: 'Explain the mechanism.', thesis: 'Warm water is the fuel.', claimIds: ['c3'], keyPoints: [], visualOptions: [] },
    { id: 'm-cons', section: 'consequences', title: 'Open questions', purpose: 'What is not known.', thesis: 'Damage is unclear.', claimIds: ['u1'], keyPoints: [], visualOptions: [] },
    { id: 'm-end', section: 'conclusion', title: 'Take-away', purpose: 'One clear take-away.', thesis: 'Warm oceans, fast storms.', claimIds: [], keyPoints: [], visualOptions: [] },
  ] });
  const needsApproval = await call('POST', path + '/generate', { parentVersion: 2 });
  assert.equal(needsApproval.status, 402);
  assert.equal(needsApproval.body.error.code, 'llm_approval_required');
  const generated = await call('POST', path + '/generate', { parentVersion: 2, approvedMaxEur: 3 });
  assert.equal(generated.status, 201, generated.text);
  assert.equal(generated.body.outline.origin, 'generated');
  assert.equal(generated.body.outline.checkOk, true, JSON.stringify(generated.body.outline.check.issues));
  const generation = await call('GET', '/api/v1/llm-generations/' + generated.body.generationId);
  assert.equal(generation.body.promptId, 'script.outline');
  assert.equal(generation.body.modelVersion, 'fake-gemini-114');
  assert.deepEqual(generation.body.input.facts.map((f) => f.claimId), ['c1', 'c2', 'c3', 'c4', 'c5']);
  checks.push('LLM outline: 402 without approval (estimate ≥ 1 EUR), 201 with approval; generation traceable (prompt script.outline, model version, input claims)');

  // 4. A model answer that invents a claim is stored but flagged; garbage is refused (422).
  modelAnswer = modelAnswer.replace('"claimIds":["c3"]', '"claimIds":["c3","made-up-7"]');
  const flagged = await call('POST', path + '/generate', { parentVersion: 3, approvedMaxEur: 3 });
  assert.equal(flagged.status, 201);
  assert.equal(flagged.body.outline.checkOk, false);
  modelAnswer = 'Sorry, here is a story instead.';
  const garbage = await call('POST', path + '/generate', { parentVersion: 4, approvedMaxEur: 3 });
  assert.equal(garbage.status, 422);
  assert.equal(garbage.body.error.code, 'model_output_invalid');
  const list = await call('GET', path);
  assert.deepEqual(list.body.versions.map((v) => [v.version, v.origin, v.checkOk]), [[4, 'generated', false], [3, 'generated', true], [2, 'edited', false], [1, 'drafted', true]]);
  checks.push('model answer with an invented claim is flagged; non-JSON answer 422 and no outline version');

  // 5. Guards.
  assert.equal((await call('POST', path + '/generate', { parentVersion: 4, approvedMaxEur: 99 })).status, 400);
  assert.equal((await call('POST', path + '/draft', { parentVersion: 0 })).status, 400);
  assert.equal((await call('POST', path, { outline: {}, parentVersion: 4 })).status, 400);
  assert.equal((await call('GET', path + '/versions/1')).body.origin, 'drafted');
  assert.equal((await call('GET', path + '/versions/99')).status, 404);
  assert.equal((await call('GET', path + '/draft')).status, 405);
  assert.equal((await call('DELETE', path, undefined, { origin })).status, 405);
  const crossSite = await fetch(origin + path + '/draft', { method: 'POST', headers: { Cookie: cookies, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
  checks.push('anonymous 401, cross-site 403, bad input 400, unknown version 404, GET on actions 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, versions: list.body.versions }, null, 2) + '\n');
  console.log('114 outline PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
  fake.close();
}
