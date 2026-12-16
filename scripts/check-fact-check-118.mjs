// Roadmap 118: ScriptFactCheck against the production build. A script is drafted through the
// 115 path (local Gemini stand-in, no cost) with a deliberately wrong number and an unsourced
// sentence; both must be found and marked, and review decisions must follow the rules.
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
const out = resolve(repo, '.tmp-fact-check-118-qa');
mkdirSync(out, { recursive: true });
const port = 3218;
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
    '118 runs only against the disposable bda_test database with synthetic credentials',
  );
}

// A local stand-in for the Gemini endpoint: no network, no cost. Answers are set per test.
let modelAnswer = '';
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-118',
      }),
    );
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

const server = spawn(
  'pnpm',
  ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  {
    cwd: repo,
    env: {
      ...process.env,
      ...llmEnv,
      NODE_ENV: 'production',
      NO_PROXY: '127.0.0.1',
      no_proxy: '127.0.0.1',
    },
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
      headers: {
        Cookie: cookies,
        ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const fact = (claimId, statement, keyFigure = false) => ({
    claimId,
    statement,
    figure: null,
    keyFigure,
    verdict: 'confirmed',
    when: 'on 1 May 2026',
    caveats: [],
    sources: [
      {
        publisher: 'Agency',
        url: 'https://agency.example.org/storm',
        locator: 'p. 1',
        kind: 'primary',
      },
    ],
  });
  const brief = {
    schema: 'research-brief.v1',
    version: 'brief-093-v1',
    topic: {
      key: 'c-x',
      title: 'Storm Synth',
      category: null,
      categoryLabel: null,
      places: [],
      point: null,
      score: 80,
      recommendation: 'go',
    },
    situation: 'A synthetic storm intensified rapidly.',
    chronology: [],
    facts: [
      fact('c1', 'Winds rose by 100 km/h within a day.', true),
      fact('c2', 'The storm made landfall on 2 May.'),
      fact('c3', 'Warm ocean water fuels the storm.'),
      fact('c4', 'Rainfall reached 300 mm.'),
      fact('c5', 'The storm formed on 29 April.'),
    ],
    uncertainties: [{ claimId: 'u1', text: 'Damage totals are not known yet.' }],
    notUsed: [],
    sources: [],
    visualIdeas: [{ type: 'map', idea: 'Track map', claimId: null }],
    dramaturgy: [
      { beat: 'hook', text: '', claimIds: ['c1'] },
      { beat: 'evidence', text: '', claimIds: ['c2', 'c4', 'c5'] },
      { beat: 'uncertainty', text: '', claimIds: ['u1'] },
    ],
    dataStand: [],
    readiness: { ready: true, issues: [] },
  };
  const { project } = await createProject(conn, {
    title: 'Fact check 118 ' + Date.now().toString(36),
  });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '4'.repeat(64)],
  );

  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  const chapters = drafted.body.outline.outline.chapters;
  const text = {
    hook: 'Within a single day, its winds rose by 150 km/h.',
    context: 'The storm formed on 29 April near the coast.',
    event: 'It made landfall on 2 May, and rainfall reached 300 mm.',
    science: 'Warm ocean water is its fuel.',
    consequences: 'How much damage it caused is not yet known.',
    conclusion: 'Warm water makes storms stronger, faster.',
  };
  modelAnswer = JSON.stringify({
    chapters: chapters.map((c) => ({
      chapterId: c.id,
      segments: [
        { text: text[c.section], claimIds: c.claimIds },
        // Same claim, another figure: a script-wide finding with no single segment (139, DEC-173).
        ...(c.section === 'hook'
          ? [{ text: 'Its winds climbed by 120 km/h that day.', claimIds: c.claimIds }]
          : []),
        ...(c.section === 'event'
          ? [{ text: 'About 40,000 homes lost power.', claimIds: [] }]
          : []),
      ],
    })),
  });
  const v1 = await call('POST', base + '/script/generate', { parentVersion: null });
  assert.equal(v1.status, 201, v1.text);
  const latest = (await call('GET', base + '/script')).body.latest;
  const segOf = (needle) =>
    latest.document.sections.flatMap((s) => s.segments).find((g) => g.text.includes(needle)).id;

  // 1. Acceptance: the wrong number and the unsourced sentence are found and marked.
  const r = await call('GET', base + '/script/fact-check');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.schema, 'script-fact-check.v1');
  assert.equal(r.body.scriptVersion, 1);
  assert.equal(r.body.ok, false);
  const issues = r.body.findings.filter((f) => f.severity === 'issue');
  const wrong = issues.find(
    (f) => f.segmentId === segOf('150 km/h') && f.code === 'unsupported_number',
  );
  const unsourced = issues.find(
    (f) => f.segmentId === segOf('40,000') && f.code === 'unsourced_fact',
  );
  assert.ok(wrong, 'wrong number found: ' + r.text);
  assert.ok(unsourced, 'unsourced sentence found: ' + r.text);
  assert.ok(
    !r.body.findings.some((f) => f.severity === 'issue' && f.segmentId === segOf('300 mm')),
    'correct sentence clean',
  );
  checks.push(
    `wrong number (150 km/h) -> ${wrong.code}; unsourced sentence -> ${unsourced.code}; ${r.body.summary.openIssues} open issue(s)`,
  );

  // 2. Review rules: an issue cannot be accepted; a false positive needs a reason and closes it.
  const review = (b) =>
    call('POST', base + '/script/fact-check/reviews', { scriptVersion: 1, ...b });
  assert.equal(
    (await review({ findingId: wrong.id, decision: 'accepted' })).body.error.code,
    'invalid_review',
  );
  assert.equal(
    (await review({ findingId: wrong.id, decision: 'false_positive', note: 'x' })).status,
    400,
  );
  const fp = await review({
    findingId: unsourced.id,
    decision: 'false_positive',
    note: 'Stated in the utility press release.',
  });
  assert.equal(fp.status, 201, fp.text);
  assert.equal(fp.body.summary.openIssues, r.body.summary.openIssues - 1);
  assert.equal(
    fp.body.findings.find((f) => f.id === unsourced.id).review.decision,
    'false_positive',
  );
  const wf = await review({ findingId: wrong.id, decision: 'will_fix' });
  assert.equal(wf.status, 201, wf.text);
  assert.ok(wf.body.findings.find((f) => f.id === wrong.id).open, 'will_fix keeps the issue open');
  checks.push(
    `accepted on an issue 400, short reason 400, false_positive closes it (${fp.body.summary.openIssues} open), will_fix stays open`,
  );

  // 2b. UI (139, DEC-173): findings for the whole script are listed and can be closed; a
  // false alarm needs a reason before the button works.
  const wide = r.body.findings.find((f) => f.segmentId === null && f.severity === 'issue');
  assert.ok(wide, 'script-wide issue found: ' + r.text);
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/script-studio');
  const box = page.locator('[data-script-wide-findings]');
  await box.waitFor({ timeout: 30000 });
  const button = box.locator(`[data-review-finding="${wide.id}"]`);
  assert.equal(await button.isDisabled(), true, 'false alarm needs a reason first');
  await box.locator(`[data-review-reason="${wide.id}"]`).fill('Both figures are the same gust.');
  assert.equal(await button.isDisabled(), false, 'reason given, button enabled');
  await button.click();
  await page.locator('[data-script-notice]', { hasText: 'Marked as a false alarm.' }).waitFor();
  const after = await call('GET', base + '/script/fact-check');
  const closed = after.body.findings.find((f) => f.id === wide.id);
  assert.equal(closed.open, false, 'script-wide issue closed: ' + after.text);
  assert.equal(closed.review.note, 'Both figures are the same gust.');
  await page.locator(`[data-review-finding="${wide.id}"]`).waitFor({ state: 'detached' });
  checks.push(
    `UI: script-wide ${wide.code} listed above the scenes; False alarm disabled until a reason is given, then closes it`,
  );

  // 3. Guards.
  assert.equal(
    (await review({ scriptVersion: 2, findingId: wrong.id, decision: 'will_fix' })).status,
    409,
  );
  assert.equal((await review({ findingId: '0'.repeat(16), decision: 'will_fix' })).status, 404);
  assert.equal((await review({ findingId: wrong.id, decision: 'maybe' })).status, 400);
  assert.equal((await review({ findingId: wrong.id, decision: 'will_fix', extra: 1 })).status, 400);
  assert.equal((await call('GET', base + '/script/fact-check?x=1')).status, 400);
  const { project: empty } = await createProject(conn, {
    title: 'Fact check 118 empty ' + Date.now().toString(36),
  });
  assert.equal(
    (await call('GET', '/api/v1/projects/' + empty.id + '/script/fact-check')).body.error.code,
    'no_script',
  );
  assert.equal((await call('POST', base + '/script/fact-check', {})).status, 405);
  assert.equal((await call('GET', base + '/script/fact-check/reviews')).status, 405);
  checks.push(
    'old version 409, unknown finding 404, bad decision/field/query 400, no script 409, wrong methods 405',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks, report: wf.body }, null, 2) + '\n',
  );
  console.log('118 fact check PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* gone */
  }
  await conn.pool.end();
  fake.close();
}
