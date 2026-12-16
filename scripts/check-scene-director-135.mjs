// Roadmap 135: SceneDirectorJob against the production build. Local stand-ins for Gemini text
// and speech (no network, no cost). The scene plan is built only from an approved script; without
// an approved narration every scene lacks its time; after the voice approval every scene has its
// time on the approved timing; footage scenes without cleared media are gaps until a documented
// "generated graphic" fallback (109) turns them into an animation. Only a plan without gaps is
// ready; saving appends a version, an unchanged plan creates none. Guards, layout and axe.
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
const out = resolve(repo, '.tmp-scene-director-135-qa');
mkdirSync(out, { recursive: true });
const port = 3235;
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
    '135 runs only against the disposable bda_test database with synthetic credentials',
  );
}

// A local stand-in for the Gemini endpoints (text and speech): no network, no cost.
let modelAnswer = '';
const ttsCalls = [];
/** True word times (relative to the segment) per spoken text. */
const spoken = new Map();
/** Word bursts (length by letters), 30 ms between words, pauses at punctuation. */
function speak(text, scale = 1) {
  const rate = 24000;
  const words = [];
  let t = 0.08;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const d = scale * (0.12 + 0.045 * w.replace(/[^\p{L}\p{N}]/gu, '').length);
    words.push({ text: w, start: t, end: t + d });
    t += d + (/[.!?]$/.test(w) ? 0.45 : /[,;:]$/.test(w) ? 0.25 : 0.03);
  }
  const samples = Math.round((t + 0.12) * rate);
  const pcm = Buffer.alloc(samples * 2);
  for (const w of words)
    for (let i = Math.round(w.start * rate); i < Math.round(w.end * rate); i++) {
      const x = i / rate;
      const env = Math.min(1, (x - w.start) / 0.01, (w.end - x) / 0.01);
      const v = 5000 * env * Math.sin(2 * Math.PI * (170 + 30 * Math.sin(2 * Math.PI * 4 * x)) * x);
      pcm.writeInt16LE(Math.round(v), i * 2);
    }
  return { pcm, words };
}
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.includes('-tts:')) {
      const body = JSON.parse(raw);
      const voice = body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;
      ttsCalls.push({ voice, text: body.contents[0].parts[0].text });
      // The delivery instruction is not spoken.
      const said = body.contents[0].parts[0].text.replace(
        /^Read aloud as [^.]*\.( Speak [^.]*\.)? /,
        '',
      );
      const { pcm, words } = speak(said);
      spoken.set(said, words);
      return res.end(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;codec=pcm;rate=24000',
                      data: pcm.toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
          modelVersion: 'fake-tts-135',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-135',
      }),
    );
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const apiBase = `http://127.0.0.1:${fake.address().port}/v1beta`;
const llmEnv = {
  BDA_LLM_PROVIDER: 'gemini',
  BDA_LLM_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'SYNTHETIC-not-a-key',
  // Synthetic low prices: these calls stay below the 1 EUR approval line.
  BDA_LLM_PRICE_INPUT_USD_PER_M: '1',
  BDA_LLM_PRICE_OUTPUT_USD_PER_M: '2',
  BDA_LLM_API_BASE: apiBase,
  BDA_TTS_PROVIDER: 'gemini',
  BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS: '10',
  BDA_TTS_API_BASE: apiBase,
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
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CI ? { channel: 'chrome' } : {}),
  });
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
    title: 'Scene director 135 ' + Date.now().toString(36),
  });
  const base = '/api/v1/projects/' + project.id;
  await conn.pool.query(
    `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash) VALUES ($1::uuid, 1, $2, 'selected', $3::jsonb, $4)`,
    [project.id, 'c-' + randomUUID(), JSON.stringify({ brief }), '4'.repeat(64)],
  );

  const plan = () => call('GET', base + '/scene-plan');
  const savePlan = () => call('POST', base + '/scene-plan', {});

  // 1. No approved script: no scene plan.
  let r = await plan();
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'script_not_approved');

  const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
  const chapters = drafted.body.outline.outline.chapters;
  const text = {
    hook: 'Within a single day, its winds rose by one hundred kilometres per hour.',
    context: 'The storm formed on 29 April near the coast.',
    event: 'It came ashore on 2 May, and rainfall reached 300 mm.',
    science: 'Warm ocean water is its fuel, and the sea was unusually warm.',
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
  const visuals = await call('POST', base + '/script/visual-intents', {
    parentVersion: (await latest()).version,
  });
  assert.ok(visuals.status === 201 || visuals.status === 200, visuals.text);
  for (const s of (await latest()).document.sections) {
    const e = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op: { op: 'approve_section', sectionId: s.id },
    });
    assert.ok(e.status === 201 || e.status === 200, e.text);
  }
  const approved = await call('POST', base + '/script/approval', {
    scriptVersion: (await latest()).version,
    decision: 'approved',
  });
  assert.equal(approved.status, 201, approved.text);
  const script = await latest();
  const segments = script.document.sections.flatMap((s) => s.segments);

  // 2. Approved script, no approved narration: every scene lacks its time; nothing is ready.
  r = await plan();
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.plan.ready, false);
  assert.equal(r.body.plan.scriptVersion, script.version);
  assert.equal(r.body.plan.scenes.length, segments.length);
  assert.ok(r.body.plan.scenes.every((s) => s.gaps.includes('no_timing') && s.start === null));
  assert.ok(r.body.narrationReasons.length >= 1);
  assert.equal(r.body.saved.latest, null);
  const renderStep = browserOrigin + '/admin/projects/' + project.id + '/studio/video-production';
  await page.goto(renderStep);
  await page.locator('.scene-plan[data-scene-plan-ready="false"]').waitFor();
  await page.getByText('No approved narration timing:').waitFor();
  checks.push(
    `without an approved script the plan is 409 script_not_approved; with the approved script (v${script.version}) but no approved narration all ${segments.length} scenes show "no time" and step 7 shows the plan as not ready`,
  );

  // 3. Approve a take: every scene gets its time on the approved timing.
  const narration = base + '/voice/narration';
  const created = await call('POST', narration, {
    presetId: 'documentary_male',
    voiceId: 'Charon',
    language: 'en',
    speed: 1,
  });
  assert.equal(created.status, 201, created.text);
  let take = created.body.take;
  while (take.status !== 'succeeded') {
    const run = await call('POST', `${narration}/takes/${take.id}/run`, {});
    assert.equal(run.status, 200, run.text);
    take = run.body.take;
  }
  const voiced = await call('POST', base + '/voice/approval', {
    takeId: take.id,
    decision: 'approved',
    expectedVersion: 0,
  });
  assert.equal(voiced.status, 201, voiced.text);
  const timing = (await call('GET', base + '/voice/approved-narration')).body.timing;
  r = await plan();
  assert.equal(r.body.plan.takeId, take.id);
  assert.deepEqual(r.body.narrationReasons, []);
  for (const s of r.body.plan.scenes) {
    const t = timing.segments.find((x) => x.segmentId === s.segmentId);
    assert.ok(t, s.segmentId);
    assert.equal(s.start, Math.round(t.start * 1000) / 1000);
    assert.equal(s.end, Math.round(t.end * 1000) / 1000);
    assert.ok(!s.gaps.includes('no_timing'));
  }
  const open = r.body.plan.scenes.filter((s) => s.gaps.includes('no_medium'));
  assert.ok(open.length >= 1, 'footage scenes without cleared media are gaps');
  assert.equal(r.body.plan.ready, false);
  checks.push(
    `after the voice approval every scene has its time on the approved timing (take ${take.id.slice(0, 8)}); ${open.length} scene(s) without cleared media stay gaps ("no medium")`,
  );

  // 4. Documented generated-graphic fallbacks: the plan is complete and ready.
  for (const s of open) {
    const fb = await call('POST', base + '/media-coverage', {
      segmentId: s.segmentId,
      kind: 'generated_graphic',
      reason: 'Synthetic 135: renderer-built graphic instead of footage.',
    });
    assert.ok(fb.status === 201 || fb.status === 200, fb.text);
  }
  r = await plan();
  assert.equal(r.body.plan.ready, true, JSON.stringify(r.body.plan.scenes.map((s) => s.gaps)));
  for (const s of r.body.plan.scenes) {
    assert.ok(s.start !== null && s.end > s.start, 'time ' + s.segmentId);
    assert.ok(s.visual, 'visual ' + s.segmentId);
    assert.ok(s.section === 'conclusion' || s.sources.length, 'source ' + s.segmentId);
    assert.ok(s.medium, 'medium ' + s.segmentId);
  }
  assert.equal(r.body.upToDate, false);
  await page.goto(renderStep);
  const panel = page.locator('.scene-plan[data-scene-plan-ready="true"]');
  await panel.waitFor();
  assert.equal(await panel.locator('tr[data-scene]').count(), segments.length);
  assert.equal(await panel.locator('tr[data-scene]:not([data-gaps="0"])').count(), 0);
  await panel.getByRole('button', { name: 'Save scene plan' }).click();
  await panel.getByText('Saved as scene plan version 1.').waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Save scene plan' }).isDisabled(), true);
  const again = await savePlan();
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.created, false);
  assert.equal(again.body.saved.latest.version, 1);
  assert.equal(again.body.saved.latest.ready, true);
  const audit = await conn.pool.query(
    "SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1::uuid AND event_type = 'project.scene_plan'",
    [project.id],
  );
  assert.equal(audit.rows[0].n, 1);
  checks.push(
    `acceptance: with documented generated-graphic fallbacks every one of the ${segments.length} scenes has time, visual, source (conclusion excepted) and medium/animation; the plan is ready, saved in the UI as version 1; saving the same plan again creates no version (200, created false, 1 audit event)`,
  );

  // 5. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#scene-plan-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `scene-plan-${width}.png`), fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'no horizontal scroll at ' + width);
  }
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

  // 6. Guards.
  const { project: other } = await createProject(conn, {
    title: 'Scene director 135 other ' + Date.now().toString(36),
  });
  assert.equal((await call('GET', `/api/v1/projects/${other.id}/scene-plan`)).status, 409);
  assert.equal((await call('GET', `/api/v1/projects/${randomUUID()}/scene-plan`)).status, 404);
  assert.equal((await call('GET', base + '/scene-plan?x=1')).status, 400);
  assert.equal((await call('POST', base + '/scene-plan', { x: 1 })).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/scene-plan')).status, 400);
  assert.equal((await call('PUT', base + '/scene-plan', {})).status, 405);
  assert.equal((await call('DELETE', base + '/scene-plan')).status, 405);
  assert.equal((await fetch(origin + base + '/scene-plan')).status, 401);
  checks.push(
    '1280/390 px without horizontal scroll, axe 0 serious; project without script 409, unknown project 404, query/unknown field/bad id 400, wrong methods 405, anonymous 401',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('135 scene director PASS:\n- ' + checks.join('\n- '));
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
