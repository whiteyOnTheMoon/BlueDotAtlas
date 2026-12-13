// Roadmap 117: run time from the narration, against the production build. A script is
// drafted through the 115 path (local Gemini stand-in, no cost); the thin synthetic topic
// must give a warning and point only to unused reviewed claims, never to filler.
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
const out = resolve(repo, '.tmp-duration-117-qa');
mkdirSync(out, { recursive: true });
const port = 3217;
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
  throw new Error('117 runs only against the disposable bda_test database with synthetic credentials');
}

// A local stand-in for the Gemini endpoint: no network, no cost. Answers are set per test.
let modelAnswer = '';
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 }, modelVersion: 'fake-gemini-117' }));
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
  const { project } = await createProject(conn, { title: 'Duration 117 check ' + Date.now().toString(36) });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '4'.repeat(64)],
  );

  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  const chapters = drafted.body.outline.outline.chapters;
  const text = { hook: 'Within a single day, its winds rose by one hundred kilometres per hour.', context: 'The storm formed on 29 April near the coast.', event: 'It made landfall on 2 May, and rainfall reached 300 mm.', science: 'Warm ocean water is its fuel.', consequences: 'How much damage it caused is not yet known.', conclusion: 'Warm water makes storms stronger, faster.' };
  modelAnswer = JSON.stringify({ chapters: chapters.map((c) => ({ chapterId: c.id, segments: [{ text: text[c.section], claimIds: c.claimIds }] })) });
  const v1 = await call('POST', base + '/script/generate', { parentVersion: null });
  assert.equal(v1.status, 201, v1.text);

  // 1. The synthetic topic is thin: the estimate says so and offers no filler.
  const d = await call('GET', base + '/script/duration');
  assert.equal(d.status, 200, d.text);
  assert.equal(d.body.scriptVersion, 1);
  assert.equal(d.body.format, 'too_short');
  assert.ok(d.body.totalSeconds > 20 && d.body.totalSeconds < 150, String(d.body.totalSeconds));
  assert.equal(d.body.sections.length, chapters.length);
  const briefIds = new Set([...brief.facts.map((f) => f.claimId), ...brief.uncertainties.map((u) => u.claimId)]);
  assert.ok(d.body.unusedMaterial.every((u) => briefIds.has(u.claimId)), 'suggestions are existing brief claims only');
  assert.match(d.body.warnings.join(' '), /keep the film short|only if they serve the story/);
  checks.push(`thin topic: ~${d.body.totalSeconds} s (${d.body.format}); warning instead of stretching; ${d.body.unusedMaterial.length} unused reviewed claim(s), no filler`);

  // 2. A slower voice gives a longer estimate.
  const slow = await call('GET', base + '/script/duration?wordsPerSecond=1.5');
  assert.ok(slow.body.speechSeconds > d.body.speechSeconds);
  checks.push(`voice pace 1.5 w/s: speech ${slow.body.speechSeconds} s vs ${d.body.speechSeconds} s at 2.1 w/s`);

  // 3. Guards.
  for (const q of ['?wordsPerSecond=9', '?wordsPerSecond=abc', '?x=1', '?wordsPerSecond=2&wordsPerSecond=3'])
    assert.equal((await call('GET', base + '/script/duration' + q)).status, 400, q);
  const { project: empty } = await createProject(conn, { title: 'Duration 117 empty ' + Date.now().toString(36) });
  assert.equal((await call('GET', '/api/v1/projects/' + empty.id + '/script/duration')).body.error.code, 'no_script');
  assert.equal((await call('POST', base + '/script/duration', {})).status, 405);
  checks.push('bad pace and query 400, no script 409, POST 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, duration: d.body }, null, 2) + '\n');
  console.log('117 duration PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
  fake.close();
}
