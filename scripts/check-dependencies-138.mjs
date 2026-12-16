// Roadmap 138: dependency graph against the production build (local Gemini stand-ins, no
// network, no cost). A finished render from the current inputs is the final version. A media
// change, a voice change and a script change each make exactly their dependents out of date;
// an outdated render is never shown as final, and paid regeneration is announced before it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  claimStudioRender,
  createProject,
  finishStudioRender,
  openDatabase,
} from '../packages/db/dist/index.js';
import { LocalStorage } from '../packages/storage/dist/index.js';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-dependencies-138-qa');
mkdirSync(out, { recursive: true });
const port = 3238;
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
    '138 runs only against the disposable bda_test database with synthetic credentials',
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
          modelVersion: 'fake-tts-138',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-138',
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

// Isolated private storage (output, media); the E2E commits the synthetic render itself.
process.env.BDA_STORAGE_TEST = '1';
const storageRoot = mkdtempSync(resolve(tmpdir(), 'bda-storage-028-deps138-'));
const scratch = mkdtempSync(resolve(tmpdir(), 'bda-deps-138-scratch-'));
const storageEnv = {
  BDA_STORAGE_TEST: '1',
  BDA_046_TEST_STORAGE_ROOT: storageRoot,
  BDA_STUDIO_RENDER_TEST_SCRATCH: scratch,
};

const server = spawn(
  'pnpm',
  ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  {
    cwd: repo,
    env: {
      ...process.env,
      ...llmEnv,
      ...storageEnv,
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
    title: 'Deps 138 ' + Date.now().toString(36),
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
  let plan = (await call('GET', base + '/scene-plan')).body.plan;
  for (const s of plan.scenes.filter((x) => x.gaps.includes('no_medium'))) {
    const fb = await call('POST', base + '/media-coverage', {
      segmentId: s.segmentId,
      kind: 'generated_graphic',
      reason: 'Synthetic 138: renderer-built graphic instead of footage.',
    });
    assert.ok(fb.status === 201 || fb.status === 200, fb.text);
  }
  plan = (await call('GET', base + '/scene-plan')).body.plan;
  assert.equal(plan.ready, true);

  const deps = async () => {
    const res = await call('GET', base + '/dependencies');
    assert.equal(res.status, 200, res.text);
    return res.body;
  };
  const stateOf = (d) => Object.fromEntries(d.artifacts.map((a) => [a.key, a.status]));
  const renders = async () => (await call('GET', base + '/renders')).body.items;
  const step = (slug) => `${browserOrigin}/admin/projects/${project.id}/studio/${slug}`;
  const control = page.locator('.render-control');
  const full = page.locator('[data-dependency-panel="all"]');

  // 0. Before anything is rendered: no final render.
  let d = await deps();
  assert.equal(d.finalRender, false);
  assert.equal(stateOf(d).render, 'missing');
  assert.equal(stateOf(d).scene_plan, 'missing');

  // 1. Save the plan and finish a render from exactly these inputs (a short synthetic MP4
  // committed like the worker does; the real worker run is covered by 137).
  const saved = await call('POST', base + '/scene-plan', {});
  assert.ok(saved.status === 201 || saved.status === 200, saved.text);
  const started = await call('POST', base + '/renders', {});
  assert.equal(started.status, 202, started.text);
  const claim = await claimStudioRender(conn);
  assert.equal(claim.id, started.body.jobId);
  const mp4 = resolve(out, 'synthetic-138.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x071522:s=320x180:r=30:d=2',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    mp4,
  ]);
  const bytes = readFileSync(mp4);
  const storage = await LocalStorage.openIsolatedTestRoot(storageRoot);
  const stored = await storage.put('rendered', `jobs/${claim.id}.mp4`, bytes);
  assert.equal(await finishStudioRender(conn, claim, { ...stored, durationMs: 2000 }), true);

  d = await deps();
  assert.deepEqual(d.stale, []);
  assert.equal(d.finalRender, true);
  assert.ok(
    d.artifacts.every((a) => a.status === 'current'),
    JSON.stringify(stateOf(d)),
  );
  assert.deepEqual((await renders())[0].outdated, []);
  await page.goto(step('video-production'));
  await page.locator('.render-control[data-render-current="true"]').waitFor();
  await control.getByText('Finished · current version').waitFor();
  await page.locator('[data-dependency-panel="all"][data-final-render="true"]').waitFor();
  assert.equal(await full.locator('[data-artifact-status="current"]').count(), 9);
  await page.screenshot({ path: resolve(out, 'final.png'), fullPage: true });
  checks.push(
    'a render made from the saved plan, approved voice and approved script is the final version: all nine artifacts current, step 7 shows "Finished · current version"',
  );

  // 2. Media change (the documented fallback of one scene is withdrawn): only scene plan and
  // render go stale; voice and script stay current.
  const scene = plan.scenes.find((s) => s.medium?.reason === 'fallback');
  assert.ok(scene, 'a scene covered by a documented fallback');
  const withdrawn = await call('POST', base + '/media-coverage', {
    segmentId: scene.segmentId,
    kind: 'withdrawn',
    reason: 'Synthetic 138: the editor wants real footage for this scene.',
  });
  assert.ok(withdrawn.status === 201 || withdrawn.status === 200, withdrawn.text);
  d = await deps();
  assert.deepEqual(d.stale, ['scene_plan', 'render']);
  assert.equal(d.finalRender, false);
  assert.equal(stateOf(d).voice_approval, 'current');
  assert.equal(stateOf(d).script_approval, 'current');
  assert.equal(stateOf(d).media, 'current');
  const render = d.artifacts.find((a) => a.key === 'render');
  assert.equal(render.cause, 'scene_plan');
  const [job] = await renders();
  assert.deepEqual(job.outdated, [
    'Rendered from scene plan v1; the scene plan has changed since and is not saved in its current form.',
  ]);
  await page.reload();
  await page.locator('.render-control[data-render-current="false"]').waitFor();
  await control.getByText('Finished · outdated').waitFor();
  await control
    .locator('[data-render-outdated]')
    .getByText('Out of date – not the final version.')
    .waitFor();
  await control.getByRole('link', { name: 'Download outdated MP4' }).waitFor();
  assert.equal(
    await control.locator('[data-render-player]').getAttribute('aria-label'),
    'Outdated render (not final)',
  );
  await page.locator('[data-dependency-panel="all"][data-final-render="false"]').waitFor();
  await full.locator('[data-artifact="scene_plan"][data-artifact-status="stale"]').waitFor();
  await page.screenshot({ path: resolve(out, 'outdated.png'), fullPage: true });
  // Restoring the fallback restores exactly the rendered inputs: the render is final again.
  const restored = await call('POST', base + '/media-coverage', {
    segmentId: scene.segmentId,
    kind: 'generated_graphic',
    reason: 'Synthetic 138: renderer-built graphic again.',
  });
  assert.ok(restored.status === 201 || restored.status === 200, restored.text);
  d = await deps();
  assert.deepEqual(d.stale, []);
  assert.equal(d.finalRender, true);
  checks.push(
    `a media change (fallback of ${scene.segmentId} withdrawn) makes only Scene plan and Render out of date (voice, script and media selection stay current); the render is labelled "Finished · outdated" with "Out of date – not the final version." ("${job.outdated[0]}") and "Download outdated MP4"; restoring the fallback makes the same render final again`,
  );

  // 3. Voice change: revoking the approval affects voice approval, plan and render only.
  const revoked = await call('POST', base + '/voice/approval', {
    takeId: take.id,
    decision: 'revoked',
    expectedVersion: 1,
  });
  assert.equal(revoked.status, 201, revoked.text);
  d = await deps();
  assert.equal(stateOf(d).voice_approval, 'missing');
  assert.deepEqual(d.stale, ['scene_plan', 'render']);
  assert.equal(stateOf(d).voice, 'current');
  assert.equal(stateOf(d).media, 'current');
  assert.equal(d.artifacts.find((a) => a.key === 'scene_plan').cause, 'voice_approval');
  const reapproved = await call('POST', base + '/voice/approval', {
    takeId: take.id,
    decision: 'approved',
    expectedVersion: 2,
  });
  assert.equal(reapproved.status, 201, reapproved.text);
  d = await deps();
  assert.deepEqual(d.stale, [], 'the same take and timing make plan and render current again');
  checks.push(
    'a voice change (approval revoked) leaves script, take and media current and marks Scene plan and Render stale (cause: Voice approval); approving the same take again makes plan and render current again',
  );

  // 4. Paid regeneration is announced in the step where the change is made.
  await page.goto(step('voice-studio'));
  const voiceNote = page.locator('[data-dependency-panel="voice"] [data-change-impact="voice"]');
  await voiceNote.waitFor();
  await voiceNote.getByText('Voice approval, Scene plan, Render out of date.').waitFor();
  await voiceNote.getByText(/Paid regeneration: Narration take \(TTS\)/).waitFor();
  await page.goto(step('media-library'));
  const mediaNote = page.locator('[data-dependency-panel="media"] [data-change-impact="media"]');
  await mediaNote.getByText('Scene plan, Render out of date.').waitFor();
  assert.equal(await mediaNote.locator('[data-paid-warning]').count(), 0, 'media is not paid');

  // 5. Script change: everything downstream of the script, nothing upstream.
  const before = await latest();
  const segment = before.document.sections[2].segments[0];
  const edited = await call('POST', base + '/script/edit', {
    parentVersion: before.version,
    op: { op: 'edit_segment', segmentId: segment.id, text: segment.text + ' It moved slowly.' },
  });
  assert.ok(edited.status === 201 || edited.status === 200, edited.text);
  d = await deps();
  assert.deepEqual(d.stale, [
    'script_approval',
    'voice',
    'voice_approval',
    'media',
    'scene_plan',
    'render',
  ]);
  assert.equal(stateOf(d).topic, 'current');
  assert.equal(stateOf(d).outline, 'current');
  assert.equal(stateOf(d).script, 'current');
  assert.equal(d.finalRender, false);
  const scriptImpact = d.changes.find((c) => c.change === 'script');
  assert.deepEqual(
    scriptImpact.paid.map((p) => p.key),
    ['script', 'voice'],
  );
  await page.goto(step('script-studio'));
  const scriptNote = page.locator('[data-dependency-panel="script"] [data-change-impact="script"]');
  await scriptNote.getByText(/Paid regeneration: Script \(LLM\), Narration take \(TTS\)/).waitFor();
  await page
    .locator('[data-dependency-panel="script"] [data-stale-summary]')
    .getByText(/Out of date now: Script approval, Narration take, Voice approval/)
    .waitFor();
  await page.goto(step('video-production'));
  await page.locator('.render-control[data-render-current="false"]').waitFor();
  const outdated = (await renders())[0].outdated;
  assert.ok(outdated.some((r) => /script/.test(r)));
  await full.locator('[data-artifact="script_approval"][data-artifact-status="stale"]').waitFor();
  await full
    .locator('[data-artifact="script_approval"]')
    .getByRole('link', { name: 'Go to step 5' })
    .waitFor();
  await page.screenshot({ path: resolve(out, 'script-changed.png'), fullPage: true });
  checks.push(
    `a script edit (v${before.version + 1}) makes Script approval, Narration take, Voice approval, Media selection, Scene plan and Render stale while Topic, Outline and Script stay current; steps 5/6 announce the paid regeneration (Script LLM, Narration take TTS) and step 4 announces media changes without a cost note; the render stays "outdated" (${outdated.length} reason(s))`,
  );

  // 6. Accessibility, layout, guards.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await full.scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'no horizontal scroll at ' + width);
  }
  await page.screenshot({ path: resolve(out, 'dependencies-390.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    const res = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return res.violations
      .filter((x) => x.impact === 'serious' || x.impact === 'critical')
      .map((x) => x.id);
  });
  assert.deepEqual(violations, []);
  assert.equal((await call('GET', `/api/v1/projects/${randomUUID()}/dependencies`)).status, 404);
  assert.equal((await call('GET', base + '/dependencies?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/dependencies')).status, 400);
  assert.equal((await call('POST', base + '/dependencies', {})).status, 405);
  assert.equal((await fetch(origin + base + '/dependencies')).status, 401);
  checks.push(
    '1280/390 px without horizontal scroll, axe 0 serious; unknown project 404, query/bad id 400, POST 405, anonymous 401',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('138 dependencies PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* gone */
  }
  await conn.pool.end();
  fake.close();
  rmSync(storageRoot, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}
