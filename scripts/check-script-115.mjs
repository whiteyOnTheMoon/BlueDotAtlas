// Roadmap 115: evidence-bound narration from the checked outline, against the production
// build with a local stand-in for the Gemini endpoint (no network, no cost).
// 1. A faithful draft passes. 2. A wrong number and an invented month are flagged and only
// those sections go to revision. 3. Open questions stated as fact and unsourced figures.
// 4. Unusable answers and preconditions.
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
const out = resolve(repo, '.tmp-script-115-qa');
mkdirSync(out, { recursive: true });
const port = 3215;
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
  throw new Error('115 runs only against the disposable bda_test database with synthetic credentials');
}

// A local stand-in for the Gemini endpoint: no network, no cost. Answers are set per test.
let modelAnswer = '';
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 }, modelVersion: 'fake-gemini-115' }));
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const llmEnv = {
  BDA_LLM_PROVIDER: 'gemini',
  BDA_LLM_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'SYNTHETIC-not-a-key',
  // Synthetic low price: these calls stay below the 1 EUR approval line.
  BDA_LLM_PRICE_INPUT_USD_PER_M: '1',
  BDA_LLM_PRICE_OUTPUT_USD_PER_M: '2',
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
  const { project } = await createProject(conn, { title: 'Script 115 check ' + Date.now().toString(36) });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '6'.repeat(64)],
  );

  // 0. No outline, no script.
  assert.equal((await call('POST', base + '/script/generate', { parentVersion: null })).body.error.code, 'no_outline');
  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  assert.equal(drafted.body.outline.checkOk, true);
  const chapters = drafted.body.outline.outline.chapters;
  const text = { hook: 'Within a single day, its winds rose by one hundred kilometres per hour.', context: 'The storm formed on 29 April.', event: 'It made landfall on 2 May, and rainfall reached 300 mm.', science: 'Warm ocean water is its fuel.', consequences: 'How much damage it caused is not yet known.', conclusion: 'Warm water makes storms stronger, faster.' };
  const answer = (override = {}) => JSON.stringify({ chapters: chapters.map((c) => ({ chapterId: c.id, segments: override[c.section] ?? [{ text: text[c.section], claimIds: c.claimIds }] })) });

  // 1. A faithful draft is saved as generated, traceable, without revisions.
  modelAnswer = answer();
  const v1 = await call('POST', base + '/script/generate', { parentVersion: null });
  assert.equal(v1.status, 201, v1.text);
  assert.equal(v1.body.check.ok, true, JSON.stringify(v1.body.check.findings));
  assert.equal(v1.body.version.origin, 'generated');
  assert.equal(v1.body.version.generationId, v1.body.generationId);
  assert.ok(v1.body.version.sections.every((s) => s.status === 'draft'));
  const gen = await call('GET', '/api/v1/llm-generations/' + v1.body.generationId);
  assert.equal(gen.body.promptId, 'script.draft');
  assert.ok(gen.body.input.facts.every((f) => f.claimId.startsWith('c')));
  checks.push(`faithful draft: ${v1.body.version.sections.length} sections, all claims cited, no findings; generation script.draft traceable`);

  // 2. A wrong number and an invented month: warning and revision for exactly those sections.
  const hook = chapters.find((c) => c.section === 'hook');
  const event = chapters.find((c) => c.section === 'event');
  modelAnswer = answer({ hook: [{ text: 'Within a single day, its winds rose by 150 km/h.', claimIds: hook.claimIds }], event: [{ text: 'It made landfall in June.', claimIds: event.claimIds }] });
  const v2 = await call('POST', base + '/script/generate', { parentVersion: 1 });
  assert.equal(v2.status, 201, v2.text);
  assert.equal(v2.body.check.ok, false);
  assert.deepEqual(v2.body.check.findings.filter((f) => f.severity === 'issue').map((f) => f.code).sort(), ['unsupported_month', 'unsupported_number']);
  assert.deepEqual(v2.body.version.sections.filter((s) => s.status === 'needs_review').map((s) => s.key).sort(), ['event', 'hook']);
  const read = await call('GET', base + '/script');
  assert.equal(read.body.check.ok, false);
  assert.equal(read.body.latest.note, 'draft: 2 section(s) to revise');
  checks.push('wrong number (150) and invented month (June) flagged; only hook and event set to needs_review; GET shows the check');

  // 3. An open question stated as fact and an unsourced figure are issues too.
  const cons = chapters.find((c) => c.section === 'consequences');
  modelAnswer = answer({ consequences: [{ text: 'The damage was enormous.', claimIds: cons.claimIds }], context: [{ text: 'About 5000 people live on this coast.', claimIds: [] }] });
  const v3 = await call('POST', base + '/script/generate', { parentVersion: 2 });
  assert.deepEqual([...new Set(v3.body.check.findings.filter((f) => f.severity === 'issue').map((f) => f.code))].sort(), ['uncertainty_not_marked', 'unsourced_fact', 'unsupported_number']);
  checks.push('settled open question, unsourced and invented figure (5000) flagged as issues');

  // 4. Unusable answers, stale parent, unchecked outline.
  modelAnswer = '[VISUAL: storm] Here is a script.';
  assert.equal((await call('POST', base + '/script/generate', { parentVersion: 3 })).status, 422);
  modelAnswer = answer();
  assert.equal((await call('POST', base + '/script/generate', { parentVersion: 1 })).body.error.code, 'version_conflict');
  const bad = structuredClone(drafted.body.outline.outline);
  bad.chapters[0].claimIds = ['invented'];
  await call('POST', base + '/outline', { outline: bad, parentVersion: 1 });
  assert.equal((await call('POST', base + '/script/generate', { parentVersion: 3 })).body.error.code, 'outline_not_checked');
  assert.equal((await call('POST', base + '/script/generate', { parentVersion: 3, x: 1 })).status, 400);
  assert.equal((await call('GET', base + '/script/generate')).status, 405);
  checks.push('non-JSON answer 422, stale parent 409, unchecked outline 409, bad input 400, GET 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, check: read.body.check }, null, 2) + '\n');
  console.log('115 narration PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
  fake.close();
}
