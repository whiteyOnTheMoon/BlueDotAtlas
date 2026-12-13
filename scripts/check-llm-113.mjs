// Roadmap 113: LLM generations are stored and traceable (offline fixture model, no paid call).
// 1. A generation is listed with prompt id/version/hash, model and cost; the detail has input
//    and output. 2. A generated script version must name its generation. 3. Guards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createProject, llmGenerationStore, openDatabase } from '../packages/db/dist/index.js';
import { definePrompt, fixtureAdapter, runGeneration } from '../packages/providers/dist/llm/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-llm-113-qa');
mkdirSync(out, { recursive: true });
const port = 3213;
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
  throw new Error('113 runs only against the disposable bda_test database with synthetic credentials');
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
  const example = JSON.parse(readFileSync(resolve(repo, 'docs/editorial/script.v1.example.json'), 'utf8'));
  const { project } = await createProject(conn, { title: 'LLM 113 check ' + Date.now().toString(36) });
  const snapHash = '9'.repeat(64);
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
    [project.id, 'c-' + randomUUID(), snapHash],
  );

  // 1. A generation (offline fixture model) is stored and traceable through the API.
  const prompt = definePrompt({ id: 'check.outline', version: '1.0', system: 'Synthetic.', user: 'Claims: {{claims}}', maxOutputTokens: 500, thinkingBudget: 0 });
  const adapter = fixtureAdapter(() => 'Synthetic outline text.', { model: 'fixture-check', pricing: { inputUsdPerM: 1, outputUsdPerM: 1 } });
  const { id } = await runGeneration({ adapter, prompt, input: { claims: ['claim-1'] }, store: llmGenerationStore(conn), purpose: 'outline', projectId: project.id });
  assert.equal((await fetch(origin + '/api/v1/llm-generations')).status, 401);
  const list = await call('GET', '/api/v1/llm-generations?projectId=' + project.id);
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 1);
  const item = list.body.items[0];
  assert.deepEqual([item.promptId, item.promptVersion, item.promptHash, item.model, item.status], ['check.outline', '1.0', prompt.hash, 'fixture-check', 'succeeded']);
  assert.equal('input' in item || 'output' in item, false, 'the list carries no input or output');
  assert.ok(typeof list.body.monthSpendEur === 'number');
  const one = await call('GET', '/api/v1/llm-generations/' + id);
  assert.deepEqual(one.body.input, { claims: ['claim-1'] });
  assert.equal(one.body.output, 'Synthetic outline text.');
  checks.push('generation listed with prompt id/version/hash, model and cost; detail shows input and output');

  // 2. A generated script version must name its generation.
  const path = '/api/v1/projects/' + project.id + '/script';
  const document = { ...example, projectId: project.id, basedOn: { snapshotVersion: 1, snapshotHash: snapHash } };
  const missing = await call('POST', path, { document, parentVersion: null, origin: 'generated' });
  assert.equal(missing.status, 409);
  assert.equal(missing.body.error.code, 'generation_missing');
  const saved = await call('POST', path, { document, parentVersion: null, origin: 'generated', generationId: id });
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.body.version.generationId, id);
  checks.push('generated script version without generation 409; with generation 201 and traceable');

  // 3. Guards.
  for (const q of ['?projectId=nope', '?limit=0', '?limit=500', '?x=1', '?limit=1&limit=2']) {
    assert.equal((await call('GET', '/api/v1/llm-generations' + q)).status, 400, q);
  }
  assert.equal((await call('GET', '/api/v1/llm-generations/' + randomUUID())).status, 404);
  assert.equal((await call('GET', '/api/v1/llm-generations/nope')).status, 400);
  assert.equal((await call('POST', '/api/v1/llm-generations', {})).status, 405);
  assert.equal((await call('DELETE', '/api/v1/llm-generations/' + id, undefined, { origin })).status, 405);
  assert.equal((await call('POST', path, { document, parentVersion: 1, generationId: 'x' })).status, 400);
  checks.push('anonymous 401, bad queries 400, unknown 404, read-only 405, invalid generationId 400');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks, generation: item }, null, 2) + '\n');
  console.log('113 LLM generations PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
