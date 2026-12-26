// Roadmap 116: visual and animation intents per segment, against the production build.
// A script is drafted through the 115 path (local Gemini stand-in, no cost), then intents are
// derived without a model: every segment gets a visual task, none is a text card.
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
const out = resolve(repo, '.tmp-visual-116-qa');
mkdirSync(out, { recursive: true });
const port = 3216;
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
  throw new Error('116 runs only against the disposable bda_test database with synthetic credentials');
}

// A local stand-in for the Gemini endpoint: no network, no cost. Answers are set per test.
let modelAnswer = '';
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 }, modelVersion: 'fake-gemini-116' }));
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
  const { project } = await createProject(conn, { title: 'Visual 116 check ' + Date.now().toString(36) });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '5'.repeat(64)],
  );

  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  const chapters = drafted.body.outline.outline.chapters;
  const text = { hook: 'Within a single day, its winds rose by one hundred kilometres per hour.', context: 'The storm formed on 29 April near the coast.', event: 'It made landfall on 2 May, and rainfall reached 300 mm.', science: 'Warm ocean water is its fuel.', consequences: 'How much damage it caused is not yet known.', conclusion: 'Warm water makes storms stronger, faster.' };
  modelAnswer = JSON.stringify({ chapters: chapters.map((c) => ({ chapterId: c.id, segments: [{ text: text[c.section], claimIds: c.claimIds }] })) });
  const v1 = await call('POST', base + '/script/generate', { parentVersion: null });
  assert.equal(v1.status, 201, v1.text);

  // 1. Before: no visual tasks — the lint fails.
  const before = await call('GET', base + '/script/visual-intents');
  assert.equal(before.status, 200);
  assert.equal(before.body.schema, 'visual-intents.v1');
  assert.equal(before.body.lint.ok, false);
  assert.ok(before.body.lint.findings.every((f) => f.code === 'no_visual'));

  // 2. Derive: every segment gets a visual task, none is a text card; a new version is saved.
  const applied = await call('POST', base + '/script/visual-intents', { parentVersion: 1 });
  assert.equal(applied.status, 201, applied.text);
  assert.equal(applied.body.version.version, 2);
  assert.equal(applied.body.intents.lint.ok, true, JSON.stringify(applied.body.intents.lint.findings));
  const rows = applied.body.intents.segments;
  assert.ok(rows.every((r) => r.visualIntent && r.visualIntent.kind !== 'text_card' && r.animationIntent));
  const bySection = Object.fromEntries(rows.map((r) => [r.section, r.visualIntent.kind]));
  // DEC-190: derived intents are real imagery (the renderer draws no maps or charts from a plan).
  assert.equal(bySection.science, 'footage');
  assert.equal(bySection.hook, 'footage');
  assert.ok(rows.every((r) => !['map', 'chart', 'diagram', 'timeline'].includes(r.visualIntent.kind)), 'footage everywhere');
  checks.push(`every segment has a visual task (${applied.body.intents.lint.kinds.join(', ')}); footage everywhere (DEC-190), no text card; lint ok; saved as version 2`);

  // 3. Manual intents survive a re-run; the text is untouched.
  const doc = applied.body.version.document;
  doc.sections[0].segments[0].visualIntent = { ...doc.sections[0].segments[0].visualIntent, kind: 'footage', subject: 'Chosen by hand' };
  const manual = await call('POST', base + '/script', { document: doc, parentVersion: 2, origin: 'edited' });
  assert.equal(manual.status, 201);
  const again = await call('POST', base + '/script/visual-intents', { parentVersion: 3 });
  assert.equal(again.status, 200, 'nothing to fill: no new version');
  assert.equal(again.body.version.document.sections[0].segments[0].visualIntent.subject, 'Chosen by hand');
  assert.deepEqual(again.body.version.document.sections.map((s) => s.segments[0].text), v1.body.version.document.sections.map((s) => s.segments[0].text));
  checks.push('a hand-chosen intent survives a re-run (no new version); narration text unchanged');

  // 4. Guards.
  assert.equal((await call('POST', base + '/script/visual-intents', { parentVersion: 1 })).body.error.code, 'version_conflict');
  assert.equal((await call('POST', base + '/script/visual-intents', { parentVersion: 3, overwrite: 'yes' })).status, 400);
  assert.equal((await call('POST', base + '/script/visual-intents', { parentVersion: null })).status, 400);
  const { project: empty } = await createProject(conn, { title: 'Visual 116 empty ' + Date.now().toString(36) });
  assert.equal((await call('GET', '/api/v1/projects/' + empty.id + '/script/visual-intents')).body.error.code, 'no_script');
  assert.equal((await call('DELETE', base + '/script/visual-intents', undefined, { origin })).status, 405);
  checks.push('stale parent 409, bad input 400, no script 409, DELETE 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, intents: applied.body.intents }, null, 2) + '\n');
  console.log('116 visual intents PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
  fake.close();
}
