// Roadmap 119: Script Studio (wizard step 5) against the production build. A six-scene script
// is drafted through the 115 path (local Gemini stand-in, no cost); all scenes are approved in
// the UI, scene 4 is edited and regenerated, and every other approved scene stays untouched.
// A stale save that would overwrite or drop an approved scene is refused. Axe WCAG 2.1 AA.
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
const out = resolve(repo, '.tmp-script-editor-119-qa');
mkdirSync(out, { recursive: true });
const port = 3219;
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
    '119 runs only against the disposable bda_test database with synthetic credentials',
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
        modelVersion: 'fake-gemini-119',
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
    title: 'Script editor 119 ' + Date.now().toString(36),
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

  // 1. Step 5 shows the scenes; every scene is approved with the keyboard-reachable buttons.
  page.on('dialog', (d) => void d.accept());
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/script-studio');
  await page.locator('#script-studio-title').waitFor();
  assert.equal(await page.locator('.script-scene').count(), 6);
  for (let n = 1; n <= 6; n++) {
    const version = (await latest()).version;
    await page.getByRole('button', { name: 'Approve scene ' + n, exact: true }).click();
    await page.locator(`[data-script-version="${version + 1}"]`).waitFor();
  }
  const approved = await latest();
  assert.ok(
    approved.document.sections.every((s) => s.status === 'approved'),
    'all approved',
  );
  checks.push(`step 5 lists 6 scenes; all approved in the UI (version ${approved.version})`);

  // 2. Acceptance: editing scene 4 does not touch any other approved scene.
  const scene4 = approved.document.sections[3];
  const box = page.locator('#seg-' + scene4.segments[0].id);
  await box.fill('Warm water at the surface feeds the storm.');
  await page.getByText('Saving reopens this scene for review.').waitFor();
  await page
    .locator(`[data-section="${scene4.id}"]`)
    .getByRole('button', { name: 'Save text' })
    .click();
  await page.locator(`[data-script-version="${approved.version + 1}"]`).waitFor();
  const edited = await latest();
  assert.equal(edited.document.sections[3].status, 'needs_review');
  assert.equal(
    edited.document.sections[3].segments[0].text,
    'Warm water at the surface feeds the storm.',
  );
  for (const i of [0, 1, 2, 4, 5])
    assert.deepEqual(
      edited.document.sections[i],
      approved.document.sections[i],
      'scene ' + (i + 1) + ' unchanged',
    );
  checks.push(
    'edit of scene 4 in the UI: scene 4 needs review, scenes 1-3, 5, 6 stay approved and byte-identical',
  );

  // 3. A stale editor cannot overwrite or drop an approved scene.
  const stale = structuredClone(edited.document);
  stale.sections[1].segments[0].text = 'Overwritten by a stale tab.';
  const r1 = await call('POST', base + '/script', {
    document: stale,
    parentVersion: edited.version,
    origin: 'edited',
  });
  assert.equal(r1.status, 409, r1.text);
  assert.equal(r1.body.error.code, 'approved_section_protected');
  const dropped = {
    ...edited.document,
    sections: edited.document.sections.filter((_, i) => i !== 4),
  };
  assert.equal(
    (
      await call('POST', base + '/script', {
        document: dropped,
        parentVersion: edited.version,
        origin: 'edited',
      })
    ).body.error.code,
    'approved_section_protected',
  );
  const old = await call('POST', base + '/script/edit', {
    parentVersion: approved.version,
    op: { op: 'reopen_section', sectionId: 's-x' },
  });
  assert.equal(old.body.error.code, 'version_conflict');
  checks.push(
    'stale save changing scene 2 or dropping scene 5: 409 approved_section_protected; old parent version: 409',
  );

  // 4. Regenerate scene 4 only (local model stand-in); the rest stays approved and identical.
  const ch4 = chapters.find((c) => 's-' + c.id.replace(/^ch-/, '') === scene4.id);
  modelAnswer = JSON.stringify({
    chapters: [
      {
        chapterId: ch4.id,
        segments: [
          { text: 'Warm ocean water gives the storm its energy.', claimIds: ch4.claimIds },
        ],
      },
    ],
  });
  await page.getByRole('button', { name: 'Regenerate scene 4', exact: true }).click();
  await page.locator(`[data-script-version="${edited.version + 1}"]`).waitFor();
  const regen = await latest();
  assert.equal(regen.origin, 'regenerated');
  assert.ok(regen.generationId);
  assert.equal(
    regen.document.sections[3].segments[0].text,
    'Warm ocean water gives the storm its energy.',
  );
  assert.equal(regen.document.sections[3].status, 'draft');
  for (const i of [0, 1, 2, 4, 5])
    assert.deepEqual(regen.document.sections[i], approved.document.sections[i]);
  assert.equal(
    (
      await call(
        'POST',
        base + '/script/sections/' + approved.document.sections[0].id + '/regenerate',
        { parentVersion: regen.version },
      )
    ).body.error.code,
    'section_approved',
  );
  assert.equal(
    (await call('POST', base + '/script/generate', { parentVersion: regen.version })).body.error
      .code,
    'approved_sections_exist',
  );
  checks.push(
    'regenerate scene 4 in the UI: only scene 4 replaced (draft, own LLM generation); approved scene cannot be regenerated; full redraft refused while scenes are approved',
  );

  // 5. Earlier versions are viewable read-only; axe has no serious findings.
  await page.locator('#script-version-view').selectOption(String(first.version));
  await page.locator(`[data-viewing="${first.version}"]`).waitFor();
  await page.locator('#script-studio-title').scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(out, 'script-studio-1280.png'), fullPage: true });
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
  checks.push(`version ${first.version} viewable read-only; axe WCAG 2.1 AA: 0 serious`);

  // 6. Guards.
  for (const bad of [
    { parentVersion: regen.version, op: { op: 'delete_section', sectionId: 's-1' } },
    { parentVersion: regen.version, op: { op: 'edit_segment', segmentId: 'g-1-1', text: '' } },
    { parentVersion: regen.version, op: { op: 'approve_section', sectionId: 's-1', x: 1 } },
    { op: { op: 'reopen_section', sectionId: 's-1' } },
  ])
    assert.equal((await call('POST', base + '/script/edit', bad)).status, 400, JSON.stringify(bad));
  assert.equal(
    (
      await call('POST', base + '/script/edit', {
        parentVersion: regen.version,
        op: { op: 'edit_segment', segmentId: 'nope', text: 'x' },
      })
    ).status,
    404,
  );
  assert.equal((await call('GET', base + '/script/edit')).status, 405);
  assert.equal((await call('GET', base + '/script/sections/s-1/regenerate')).status, 405);
  checks.push(
    'unknown op / empty text / extra field / missing version 400, unknown segment 404, GET 405',
  );

  // 7. 139 (DEC-179): a scene well below its word budget is marked short; "Lengthen" rewrites
  // it from the same facts (own generation, purpose script_expand), then "Approve all clean
  // scenes" approves what has no open fact-check issue in one go.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/script-studio');
  await page.locator(`[data-script-version="${regen.version}"]`).waitFor();
  assert.equal(
    await page.locator('[data-scene-short]').count(),
    6,
    'one-sentence scenes are short',
  );
  await page.locator('[data-lengthen-short="1"]').waitFor();
  const explain = [
    'Warm ocean water gives the storm its energy, and that is the key to this story.',
    'Water that is warm at the surface evaporates quickly, and the moist air rises into the clouds.',
    'As that vapour condenses high above the sea, it releases heat, and the heat makes the air rise even faster.',
    'Air near the surface rushes in to replace it, so the winds grow stronger while the storm stays over warm water.',
    'This is why the warm sea matters so much: it feeds the storm for as long as the storm can reach it.',
    'Once the storm moves over land or cooler water, it loses this supply and begins to weaken.',
  ];
  modelAnswer = JSON.stringify({
    chapters: [
      {
        chapterId: ch4.id,
        segments: [
          { text: explain.slice(0, 2).join(' '), claimIds: ch4.claimIds },
          { text: explain.slice(2, 4).join(' '), claimIds: ch4.claimIds },
          { text: explain.slice(4).join(' '), claimIds: ch4.claimIds },
        ],
      },
    ],
  });
  await page.locator('[data-lengthen-short="1"]').click();
  await page.locator(`[data-script-version="${regen.version + 1}"]`).waitFor();
  const longer = await latest();
  assert.equal(longer.origin, 'regenerated');
  assert.equal(longer.document.sections[3].segments.length, 3);
  const purpose = await conn.pool.query('SELECT purpose FROM llm_generations WHERE id = $1', [
    longer.generationId,
  ]);
  assert.equal(purpose.rows[0].purpose, 'script_expand');
  for (const i of [0, 1, 2, 4, 5])
    assert.deepEqual(longer.document.sections[i], approved.document.sections[i]);
  assert.equal(await page.locator(`[data-scene-short="${scene4.id}"]`).count(), 0);
  await page.locator('[data-approve-clean="1"]').click();
  await page.locator(`[data-script-version="${longer.version + 1}"]`).waitFor();
  assert.ok((await latest()).document.sections.every((s) => s.status === 'approved'));
  assert.equal(
    (
      await call('POST', base + '/script/sections/s-1/regenerate', {
        parentVersion: longer.version + 1,
        mode: 'longer',
      })
    ).status,
    400,
  );
  checks.push(
    'short scene 4 lengthened in the UI (3 segments, purpose script_expand, other scenes identical); "Approve all clean scenes" approves it; unknown mode 400',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('119 script editor PASS:\n- ' + checks.join('\n- '));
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
