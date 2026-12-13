// Roadmap 120: ScriptApproval and dependency invalidation against the production build. A
// script is drafted (local Gemini stand-in, no cost), its scenes approved and the script
// approved in the UI; voice and render work is registered; after a text change the approval
// lapses and the old voice take is "recheck" — also after the new text is approved again.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createProject, openDatabase } from '../packages/db/dist/index.js';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-script-approval-120-qa');
mkdirSync(out, { recursive: true });
const port = 3220;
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
    '120 runs only against the disposable bda_test database with synthetic credentials',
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
        modelVersion: 'fake-gemini-120',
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
    title: 'Script approval 120 ' + Date.now().toString(36),
  });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '4'.repeat(64)],
  );

  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  const chapters = drafted.body.outline.outline.chapters;
  const text = {
    hook: 'Within a single day, its winds rose by one hundred kilometres per hour.',
    context: 'The storm formed on 29 April near the coast.',
    event: 'It made landfall on 2 May, and rainfall reached 300 mm.',
    science: 'Warm ocean water is its fuel.',
    consequences: 'How much damage it caused is not yet known.',
    conclusion: 'Warm water makes storms stronger, faster.',
  };
  modelAnswer = JSON.stringify({
    chapters: chapters.map((c) => ({
      chapterId: c.id,
      segments: [{ text: text[c.section], claimIds: c.claimIds }],
    })),
  });
  const v1 = await call('POST', base + '/script/generate', { parentVersion: null });
  assert.equal(v1.status, 201, v1.text);
  const latest = async () => (await call('GET', base + '/script')).body.latest;
  const first = await latest();
  assert.equal(first.document.sections.length, 6, 'six scenes');

  const edit = async (op) => {
    const r = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op,
    });
    assert.ok(r.status === 201 || r.status === 200, r.text);
  };
  for (const s of first.document.sections) await edit({ op: 'approve_section', sectionId: s.id });
  const ready = await latest();
  const scene4 = ready.document.sections[3];
  const scene1 = ready.document.sections[0];

  // 1. Downstream work waits for the script approval.
  const early = await call('POST', base + '/script/dependencies', {
    kind: 'voice',
    refId: 'take-early',
    scriptVersion: ready.version,
  });
  assert.equal(early.status, 409, early.text);
  assert.equal(early.body.error.code, 'not_ready');

  // 2. Approve the script in the UI.
  page.on('dialog', (d) => void d.accept('The hook needs another pass.'));
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/script-studio');
  await page.locator('#script-approval-title').waitFor();
  await page.getByRole('button', { name: 'Approve script version ' + ready.version }).click();
  await page.locator('[data-script-approved="true"]').waitFor();
  const appr = await call('GET', base + '/script/approval');
  assert.equal(appr.body.approval.approved, true);
  assert.equal(appr.body.approval.record.scriptVersion, ready.version);
  assert.equal(
    (
      await call('POST', base + '/script/approval', {
        scriptVersion: ready.version,
        decision: 'approved',
      })
    ).body.error.code,
    'not_ready',
  );
  checks.push(
    `voice before approval 409 not_ready; script version ${ready.version} approved in the UI (bound to its content hash)`,
  );

  // 3. Voice (scene 4 and scene 1) and a render are made from the approved version.
  for (const dep of [
    { kind: 'voice', refId: 'take-4', sectionIds: [scene4.id] },
    { kind: 'voice', refId: 'take-1', sectionIds: [scene1.id] },
    { kind: 'render', refId: 'render-1' },
  ]) {
    const r = await call('POST', base + '/script/dependencies', {
      ...dep,
      scriptVersion: ready.version,
    });
    assert.equal(r.status, 201, r.text);
  }
  await page.reload();
  await page.locator('[data-dependency="take-4"][data-status="current"]').waitFor();
  checks.push('voice take-4 (scene 4), take-1 (scene 1) and render-1 registered: all current');

  // 4. Acceptance: editing scene 4 voids the approval; the old take is never carried over.
  await page
    .locator('#seg-' + scene4.segments[0].id)
    .fill('Warm water at the surface feeds the storm.');
  await page
    .locator(`[data-section="${scene4.id}"]`)
    .getByRole('button', { name: 'Save text' })
    .click();
  await page.locator('[data-dependency="take-4"][data-status="recheck"]').waitFor();
  await page.getByText(`The approval of version ${ready.version} no longer applies`).waitFor();
  let state = (await call('GET', base + '/script/approval')).body;
  const status = (ref) => state.dependencies.find((d) => d.refId === ref);
  assert.equal(state.approval.approved, false);
  assert.match(status('take-4').reasons.join(), /narration text changed/);
  assert.equal(status('render-1').status, 'recheck');
  assert.equal(
    (
      await call('POST', base + '/script/dependencies', {
        kind: 'voice',
        refId: 'take-new',
        scriptVersion: state.latest.version,
      })
    ).body.error.code,
    'not_ready',
  );

  await page.getByRole('button', { name: 'Approve scene 4', exact: true }).click();
  const approveButton = page.getByRole('button', { name: /^Approve script version / });
  await approveButton.waitFor();
  await page.waitForFunction(() => !document.querySelector('#script-approval-blockers'));
  await approveButton.click();
  await page.locator('[data-script-approved="true"]').waitFor();
  state = (await call('GET', base + '/script/approval')).body;
  assert.equal(state.approval.approved, true);
  assert.equal(
    status('take-4').status,
    'recheck',
    'old audio stays recheck after the new text is approved',
  );
  assert.deepEqual(status('take-4').reasons, [`${scene4.id}: the narration text changed`]);
  assert.equal(status('take-1').status, 'current', 'voice of the untouched scene stays current');
  assert.equal(status('render-1').status, 'recheck');
  checks.push(
    'after editing scene 4: approval lapses, take-4 and render-1 recheck; after re-approval take-4 stays recheck (text changed), take-1 current',
  );

  // 5. Revoke in the UI; axe.
  await page.getByRole('button', { name: 'Revoke approval' }).click();
  await page.locator('[data-script-approved="false"]').waitFor();
  assert.equal(
    (await call('GET', base + '/script/approval')).body.history.at(-1).decision,
    'revoked',
  );
  await page.locator('#script-approval-title').scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(out, 'script-approval-1280.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map(
        (v) =>
          v.id +
          ': ' +
          v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(' '))
            .join(' | '),
      );
  });
  assert.deepEqual(violations, []);
  checks.push('revoke with reason in the UI; axe WCAG 2.1 AA: 0 serious');

  // 6. Guards.
  const v = (await latest()).version;
  for (const bad of [
    { scriptVersion: v, decision: 'maybe' },
    { scriptVersion: v, decision: 'approved', x: 1 },
    { decision: 'approved' },
  ])
    assert.equal(
      (await call('POST', base + '/script/approval', bad)).status,
      400,
      JSON.stringify(bad),
    );
  assert.equal(
    (await call('POST', base + '/script/approval', { scriptVersion: v - 1, decision: 'approved' }))
      .status,
    409,
  );
  assert.equal(
    (
      await call('POST', base + '/script/approval', {
        scriptVersion: v,
        decision: 'revoked',
        note: 'again',
      })
    ).body.error.code,
    'not_ready',
  );
  for (const bad of [
    { kind: 'music', refId: 'a', scriptVersion: v },
    { kind: 'voice', refId: '../x', scriptVersion: v },
    { kind: 'voice', refId: 'a', scriptVersion: v, sectionIds: ['bad id'] },
  ])
    assert.equal(
      (await call('POST', base + '/script/dependencies', bad)).status,
      400,
      JSON.stringify(bad),
    );
  assert.equal((await call('GET', base + '/script/dependencies')).status, 405);
  assert.equal((await call('DELETE', base + '/script/approval')).status, 405);
  const { project: empty } = await createProject(conn, {
    title: 'Script approval 120 empty ' + Date.now().toString(36),
  });
  assert.equal(
    (await call('GET', '/api/v1/projects/' + empty.id + '/script/approval')).body.error.code,
    'no_script',
  );
  checks.push(
    'bad decision/field/kind/refId/sections 400, old version 409, revoke without approval 409, wrong methods 405, no script 409',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('120 script approval PASS:\n- ' + checks.join('\n- '));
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
