// Roadmap 137: studio render control against the production build (local Gemini stand-ins, no
// network, no cost, synthetic text cards only). "Generate Video" queues a render with frozen
// inputs; a separate worker process renders it with the Scene V1 renderer while the browser that
// started it is closed. The editor sees status, progress, an estimate and the log, can cancel a
// running render and retry it, and finally plays and downloads the MP4.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createProject, openDatabase } from '../packages/db/dist/index.js';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-studio-render-137-qa');
mkdirSync(out, { recursive: true });
const port = 3237;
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
    '137 runs only against the disposable bda_test database with synthetic credentials',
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
          modelVersion: 'fake-tts-137',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-137',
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

// Isolated private storage (output, media) and the worker's scratch directory.
const storageRoot = mkdtempSync(resolve(tmpdir(), 'bda-storage-028-studio137-'));
const scratch = mkdtempSync(resolve(tmpdir(), 'bda-studio-137-scratch-'));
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

// The render worker: its own process, started like the VPS service, independent of the browser.
let worker;
let workerLog = '';
function startWorker() {
  worker = spawn('node', ['apps/worker/dist/run-studio-render-137.js'], {
    cwd: repo,
    env: { ...process.env, ...storageEnv, BDA_STUDIO_RENDER_POLL_MS: '500' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const keep = (d) => {
    workerLog = (workerLog + String(d)).slice(-4000);
  };
  worker.stdout.on('data', keep);
  worker.stderr.on('data', keep);
}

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
    title: 'Studio 137 ' + Date.now().toString(36),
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
  const script = await latest();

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
      reason: 'Synthetic 137: renderer-built graphic instead of footage.',
    });
    assert.ok(fb.status === 201 || fb.status === 200, fb.text);
  }
  plan = (await call('GET', base + '/scene-plan')).body.plan;
  assert.equal(plan.ready, true);

  const renders = async () => {
    const res = await call('GET', base + '/renders');
    assert.equal(res.status, 200, res.text);
    return res.body;
  };
  const waitFor = async (what, test, ms) => {
    const until = Date.now() + ms;
    for (;;) {
      const r = await renders();
      if (test(r.items[0])) return r.items[0];
      if (Date.now() > until)
        throw new Error(
          `137 timeout waiting for ${what}: ${JSON.stringify(r.items[0])}\n${workerLog}`,
        );
      await delay(500);
    }
  };
  const step7 = browserOrigin + '/admin/projects/' + project.id + '/studio/video-production';
  const control = page.locator('.render-control');
  const generate = page.locator('.render-preflight [data-generate-video]');

  // 1. Nothing rendered yet; the render endpoint knows the server may render.
  let r = await renders();
  assert.equal(r.enabled, true);
  assert.deepEqual(r.items, []);
  assert.equal((await call('POST', base + '/renders', {})).status, 409, 'unsaved plan is red');
  await page.goto(step7);
  await control.getByText('No render yet. Start one with “Generate Video” above.').waitFor();
  assert.equal(await generate.isDisabled(), true);

  // 2. Save the plan, then "Generate Video": a queued render with frozen inputs.
  await page.locator('.scene-plan').getByRole('button', { name: 'Save scene plan' }).click();
  await page.locator('.render-preflight[data-preflight-ready="true"]').waitFor();
  await generate.click();
  await page.locator('.render-control[data-render-status="queued"]').waitFor();
  await control.getByText(/about \d+ min left \(estimate, not binding\)/).waitFor();
  await page.locator('.render-preflight [data-generate-video][disabled]').waitFor();
  r = await renders();
  const first = r.items[0];
  assert.equal(first.status, 'queued');
  assert.equal(first.manifest.kind, 'studio_film_137');
  assert.equal(first.manifest.takeId, take.id);
  assert.equal(first.manifest.scriptVersion, script.version);
  assert.ok(first.etaMinutes >= 1);
  const twice = await call('POST', base + '/renders', {});
  assert.equal(twice.status, 409, twice.text);
  assert.equal(twice.body.error.code, 'render_active');
  checks.push(
    `"Generate Video" (after "Save scene plan") queues render ${first.id.slice(0, 8)} with frozen inputs (scene plan v${first.manifest.scenePlanVersion}, script v${first.manifest.scriptVersion}, take ${take.id.slice(0, 8)}, ${first.manifest.filmSeconds.toFixed(1)} s); the panel shows "Queued" with a non-binding estimate (${first.etaMinutes} min); a second start is refused (409 render_active) and the button is locked`,
  );

  // 3. The worker (a separate process) picks it up; cancelling it in the UI stops the render.
  startWorker();
  await waitFor('running', (j) => j.status === 'running', 60_000);
  await page.locator('.render-control[data-render-status="running"]').waitFor();
  await control.locator('[data-render-cancel]').click();
  await control
    .getByText(/Cancelling: the worker stops the render\.|The render was cancelled\./)
    .waitFor();
  const cancelled = await waitFor('cancelled', (j) => j.status === 'cancelled', 60_000);
  assert.deepEqual(
    cancelled.events.map((e) => e.event).filter((e) => e !== 'progress'),
    ['queued', 'started', 'cancel_requested', 'cancelled'],
  );
  assert.equal(cancelled.video.ready, false);
  await page.locator('.render-control[data-render-status="cancelled"]').waitFor();
  await page.locator('.render-preflight [data-generate-video]:not([disabled])').waitFor();
  assert.deepEqual(
    readdirSync(scratch),
    [],
    'the worker removes the partial render of a cancelled job',
  );
  checks.push(
    `the worker process claims the job ("Rendering", ${cancelled.progressPct} %); "Cancel render" stops it: status Cancelled and "Generate Video" free again, log queued → started → cancel requested → cancelled, no film, scratch directory empty`,
  );

  // 4. Retry; then the browser is closed. The render runs to its end without it.
  await control.locator('[data-render-retry]').click();
  await control.getByText('A new render is queued.').waitFor();
  r = await renders();
  const second = r.items[0];
  assert.equal(second.manifest.retryOf, first.id);
  assert.equal(second.events[0].event, 'retry');
  const retriedAgain = await call('POST', `${base}/renders/${first.id}/retry`, {});
  assert.equal(retriedAgain.status, 409, 'only the latest render can be retried');
  await context.close();
  const started = Date.now();
  const done = await waitFor('succeeded', (j) => j.status === 'succeeded', 900_000);
  const renderSeconds = Math.round((Date.now() - started) / 1000);
  const kinds = done.events.map((e) => e.event);
  assert.deepEqual(
    kinds.filter((e) => e !== 'progress'),
    ['retry', 'queued', 'started', 'succeeded'],
  );
  assert.ok(kinds.filter((e) => e === 'progress').length >= 3, 'progress is logged');
  assert.equal(done.progressPct, 100);
  assert.equal(done.etaMinutes, 0);
  assert.ok(done.video.ready);
  checks.push(
    `acceptance: "Retry render" queues ${second.id.slice(0, 8)} (retry of ${first.id.slice(0, 8)}; retrying the older job is refused) and the browser is closed; the worker renders it to the end anyway in ${renderSeconds} s, logging ${kinds.filter((e) => e === 'progress').length} progress steps`,
  );

  // 5. A new browser session sees the finished film, plays it and downloads it.
  const context2 = await browser.newContext();
  const page2 = await context2.newPage();
  await page2.goto(browserOrigin + '/admin/login');
  await page2.locator('input[name="email"]').fill(email);
  await page2.locator('input[name="password"]').fill(password);
  await page2.getByRole('button', { name: 'Sign in' }).click();
  await page2.waitForURL('**/admin');
  await page2.goto(step7);
  const control2 = page2.locator('.render-control[data-render-status="succeeded"]');
  await control2.waitFor();
  await control2.getByText('Finished').first().waitFor();
  const player = control2.locator('[data-render-player]');
  await player.waitFor();
  await page2.waitForFunction(
    () => document.querySelector('[data-render-player]')?.readyState >= 1,
    null,
    { timeout: 30_000 },
  );
  const playerSeconds = await player.evaluate((v) => v.duration);
  assert.ok(Math.abs(playerSeconds - done.manifest.filmSeconds) < 0.5, String(playerSeconds));
  const href = await control2.locator('[data-render-download]').getAttribute('href');
  assert.equal(href, done.downloadUrl);
  const cookies2 = (await context2.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const file = await fetch(origin + href, { headers: { Cookie: cookies2 } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'video/mp4');
  assert.match(file.headers.get('content-disposition'), /^attachment;/);
  const bytes = Buffer.from(await file.arrayBuffer());
  const sha = createHash('sha256').update(bytes).digest('hex');
  const art = await conn.pool.query(
    `SELECT a.checksum_sha256 FROM videos v JOIN artifacts a ON a.id = v.final_artifact_id
     WHERE v.id = $1::uuid`,
    [done.video.id],
  );
  assert.equal(art.rows[0].checksum_sha256, sha);
  const mp4 = resolve(out, 'studio-137.mp4');
  writeFileSync(mp4, bytes);
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4], {
      encoding: 'utf8',
    }),
  );
  const v = probe.streams.find((s) => s.codec_type === 'video');
  const a = probe.streams.find((s) => s.codec_type === 'audio');
  assert.deepEqual([v.codec_name, v.width, v.height, v.r_frame_rate], ['h264', 1920, 1080, '30/1']);
  assert.equal(a.codec_name, 'aac');
  assert.ok(Math.abs(Number(probe.format.duration) - done.manifest.filmSeconds) < 0.5);
  await page2.screenshot({ path: resolve(out, 'render-finished.png'), fullPage: true });
  checks.push(
    `a new browser session finds the render "Finished" and plays it (${playerSeconds.toFixed(2)} s); "Download MP4" returns 200 video/mp4 as attachment (${(bytes.length / 1e6).toFixed(2)} MB, SHA-256 equals the committed artifact); ffprobe: H.264 1920×1080 30/1 with AAC, ${Number(probe.format.duration).toFixed(2)} s`,
  );

  // 6. Guards.
  const late = await call('POST', `${base}/renders/${second.id}/cancel`, {});
  assert.equal(late.status, 409, late.text);
  assert.equal((await call('POST', `${base}/renders/${second.id}/retry`, {})).status, 409);
  assert.equal((await call('POST', `${base}/renders/${randomUUID()}/cancel`, {})).status, 404);
  assert.equal((await call('POST', `${base}/renders/not-a-uuid/cancel`, {})).status, 400);
  assert.equal((await call('POST', base + '/renders', { force: true })).status, 400);
  assert.equal((await call('GET', base + '/renders?x=1')).status, 400);
  assert.equal((await call('GET', `/api/v1/projects/${randomUUID()}/renders`)).status, 404);
  assert.equal((await call('DELETE', base + '/renders')).status, 405);
  assert.equal((await fetch(origin + base + '/renders')).status, 401);
  assert.equal(
    (
      await fetch(origin + base + '/renders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: '{}',
      })
    ).status,
    401,
  );
  const revoked = await call('POST', base + '/voice/approval', {
    takeId: take.id,
    decision: 'revoked',
    expectedVersion: 1,
  });
  assert.equal(revoked.status, 201, revoked.text);
  const blocked = await call('POST', base + '/renders', {});
  assert.equal(blocked.status, 409, blocked.text);
  assert.equal(blocked.body.error.code, 'preflight_failed');
  assert.match(blocked.body.error.message, /Narration \(TTS\)/);
  checks.push(
    'a finished render can be neither cancelled nor retried (409); unknown job 404, bad id/body/query 400, DELETE 405, anonymous 401; after revoking the voice approval a new start is refused by the server-side preflight (409 preflight_failed, names Narration (TTS))',
  );

  // 7. Accessibility and layout.
  await page2.reload();
  await control2.waitFor();
  for (const width of [1280, 390]) {
    await page2.setViewportSize({ width, height: 900 });
    await page2.locator('#render-control-title').scrollIntoViewIfNeeded();
    await page2.screenshot({ path: resolve(out, `render-${width}.png`), fullPage: true });
    const overflow = await page2.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'no horizontal scroll at ' + width);
  }
  await page2.addScriptTag({ path: axePath });
  const violations = await page2.evaluate(async () => {
    const res = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return res.violations
      .filter((x) => x.impact === 'serious' || x.impact === 'critical')
      .map((x) => x.id);
  });
  assert.deepEqual(violations, []);
  checks.push('1280/390 px without horizontal scroll, axe 0 serious');

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('137 studio render PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  for (const p of [server, worker])
    try {
      if (p) process.kill(-p.pid, 'SIGTERM');
    } catch {
      /* gone */
    }
  await conn.pool.end();
  fake.close();
  rmSync(storageRoot, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}
