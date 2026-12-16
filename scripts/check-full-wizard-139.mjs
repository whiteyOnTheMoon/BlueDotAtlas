// Roadmap 139: the full production path end to end against the production build, measured:
// Create → Sources → Topic → Media → Script → Voice → Render → MP4, with the production log in
// step 7. Everything runs through the admin UI and the admin API with the editor's session (no
// database edits during the run). News feed, LLM and TTS are local stand-ins (no network, no
// cost); the render is the real Scene V1 render by the separate worker process.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  openDatabase,
  rebuildTopicClusters,
} from '../packages/db/dist/index.js';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-full-wizard-139-qa');
mkdirSync(out, { recursive: true });
const port = 3239;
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
    '139 runs only against the disposable bda_test database with synthetic credentials',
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
          modelVersion: 'fake-tts-139',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-139',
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
const storageRoot = mkdtempSync(resolve(tmpdir(), 'bda-storage-028-wizard139-'));
const scratch = mkdtempSync(resolve(tmpdir(), 'bda-wizard-139-scratch-'));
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
  const timings = [];
  const measure = async (step, fn) => {
    const t0 = Date.now();
    const out = await fn();
    timings.push({ step, seconds: Math.round((Date.now() - t0) / 100) / 10 });
    return out;
  };
  const key = (s) => createHash('sha256').update(s).digest('hex');
  const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
  const tag = Date.now().toString(36);

  // Preparation (outside the run): two synthetic news feeds arrive through the ingestion path.
  await conn.pool.query('UPDATE news_sources SET active = false');
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 139 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-139/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 139 full wizard gate.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-139',
      startedAt: new Date(),
      durationMs: 4,
      outcome: 'ok',
      feedFormat: 'rss2',
      entries: items.map(([link, title, summary, h]) => ({
        dedupeKey: key(tag + link),
        url: link + tag,
        title: title + ' [' + tag + ']',
        summary,
        author: null,
        publishedAt: hoursAgo(h),
        credit: null,
      })),
    });
  }
  await ingest('agency', [
    [
      'https://agency.example.org/marlin-',
      'Cyclone Marlin intensifies over warm water',
      'Forecasters measured sustained winds of 185 km/h.',
      30,
    ],
  ]);
  await ingest('science', [
    [
      'https://science.example.org/marlin-',
      'Satellites watch Cyclone Marlin near the coast',
      'Warm ocean water fuels the cyclone, satellite data show.',
      20,
    ],
  ]);
  await rebuildTopicClusters(conn);

  // 1. Create (UI): "+ Create New Video".
  const title = 'QA 139 Cyclone Marlin ' + tag;
  const projectId = await measure('1 Create', async () => {
    await page.locator('#dashboard-new-title').fill(title);
    await page.locator('#dashboard-new-language').selectOption('en');
    await page.locator('#dashboard-new-minutes').fill('1');
    await page.getByRole('button', { name: '+ Create New Video', exact: true }).click();
    await page.waitForURL(/\/admin\/projects\/[a-f0-9-]{36}$/);
    return page.url().split('/').at(-1);
  });
  const base = '/api/v1/projects/' + projectId;
  const step = (slug) => `${browserOrigin}/admin/projects/${projectId}/studio/${slug}`;

  // 2. Sources (UI): the shared register shows the active feeds; nothing to set up per video.
  await measure('2 Sources', async () => {
    await page.goto(step('news-sources'));
    await page
      .getByText('QA 139 agency ' + tag)
      .first()
      .waitFor();
    await page
      .getByText('QA 139 science ' + tag)
      .first()
      .waitFor();
  });

  // 3. Topic: research claims with evidence (admin API), then "Select Topic" (UI).
  const topic = await measure('3 Topic', async () => {
    const topics = (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters;
    const found = topics.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
    assert.ok(found, 'cyclone topic built from both feeds');
    const claim = async (body, evidence) => {
      const r = await call('POST', '/api/v1/claims', { topicKey: found.key, ...body });
      assert.equal(r.status, 201, r.text);
      for (const e of evidence) {
        const ev = await call('POST', `/api/v1/claims/${r.body.id}/evidence`, {
          kind: 'primary',
          url: 'https://agency.example.org/' + randomUUID(),
          publisher: 'Example Cyclone Center',
          locator: 'Advisory 4',
          ...e,
        });
        assert.equal(ev.status, 201, ev.text);
      }
      const s = await call('PATCH', '/api/v1/claims/' + r.body.id, {
        status: 'supported',
        confidence: 'high',
      });
      assert.equal(s.status, 200, s.text);
      return r.body.id;
    };
    await claim(
      {
        statement: 'Synthetic: sustained winds reached 185 km/h.',
        kind: 'measurement',
        value: 185,
        unit: 'km/h',
        observedAt: hoursAgo(31),
      },
      [{}],
    );
    await claim({ statement: 'Synthetic: warm ocean water fuels the cyclone.', kind: 'context' }, [
      { publisher: 'Example Ocean Institute', locator: 'Bulletin 2' },
    ]);
    await claim({ statement: 'Synthetic: the cyclone formed east of the coast.', kind: 'event' }, [
      { locator: 'Advisory 1' },
    ]);
    await claim(
      {
        statement: 'Synthetic: the cyclone made landfall on 15 December 2026.',
        kind: 'event',
        observedAt: hoursAgo(10),
      },
      [{ locator: 'Advisory 9' }],
    );
    await claim(
      {
        statement: 'Synthetic: rainfall reached 250 mm in one day.',
        kind: 'measurement',
        value: 250,
        unit: 'mm',
        observedAt: hoursAgo(9),
      },
      [{ locator: 'Rain gauge summary' }],
    );
    await page.goto(step('discover-topics'));
    const card = page.locator(`[data-topic-key="${found.key}"]`);
    await page.locator('[data-topic-key]').first().waitFor();
    for (let i = 0; i < 10 && (await card.count()) === 0; i++) {
      await page.getByRole('heading', { name: 'Topic suggestions', level: 3 }).waitFor();
      if ((await card.count()) === 0)
        await page.getByRole('button', { name: /^Show more topics/ }).click();
    }
    await card.getByRole('button', { name: /^Select Topic/ }).click();
    await page.locator('.research-handoff[data-handoff-snapshot="1"]').waitFor();
    return found;
  });

  // 5. Script: outline, script (local LLM stand-in), visual intents, section approvals, approval.
  const script = await measure('5 Script', async () => {
    const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
    assert.equal(drafted.status, 201, drafted.text);
    const chapters = drafted.body.outline.outline.chapters;
    // The stand-in LLM speaks exactly the reviewed key points of each chapter.
    const say = (c) =>
      c.keyPoints.map((k) => k.replace(/^Synthetic: /, '')).join(' ') ||
      'That is what the reviewed sources show so far.';
    modelAnswer = JSON.stringify({
      chapters: chapters.map((c) => ({
        chapterId: c.id,
        segments: [{ text: say(c), claimIds: c.claimIds }],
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
    return latest();
  });

  // 6. Voice: narration take (local TTS stand-in), then the voice approval.
  const take = await measure('6 Voice', async () => {
    const narration = base + '/voice/narration';
    const created = await call('POST', narration, {
      presetId: 'documentary_male',
      voiceId: 'Charon',
      language: 'en',
      speed: 1,
    });
    assert.equal(created.status, 201, created.text);
    let t = created.body.take;
    while (t.status !== 'succeeded') {
      const run = await call('POST', `${narration}/takes/${t.id}/run`, {});
      assert.equal(run.status, 200, run.text);
      t = run.body.take;
    }
    const voiced = await call('POST', base + '/voice/approval', {
      takeId: t.id,
      decision: 'approved',
      expectedVersion: 0,
    });
    assert.equal(voiced.status, 201, voiced.text);
    return t;
  });

  // 4. Media: no licensed footage exists for a synthetic topic, so every scene without a
  // generated visual gets a documented renderer-built fallback (step 4 coverage, 109).
  const fallbacks = await measure('4 Media (after the voice, 134)', async () => {
    const plan = (await call('GET', base + '/scene-plan')).body.plan;
    const gaps = plan.scenes.filter((x) => x.gaps.includes('no_medium'));
    for (const s of gaps) {
      const fb = await call('POST', base + '/media-coverage', {
        segmentId: s.segmentId,
        kind: 'generated_graphic',
        reason: 'Synthetic 139: no licensed footage; renderer-built graphic.',
      });
      assert.ok(fb.status === 201 || fb.status === 200, fb.text);
    }
    return gaps.length;
  });

  // 7. Render (UI): save the scene plan, preflight green, "Generate Video", worker → MP4.
  const job = await measure('7 Render', async () => {
    await page.goto(step('video-production'));
    await page.locator('.scene-plan').getByRole('button', { name: 'Save scene plan' }).click();
    await page.locator('.render-preflight[data-preflight-ready="true"]').waitFor();
    await page.locator('.render-preflight [data-generate-video]').click();
    await page.locator('.render-control[data-render-status="queued"]').waitFor();
    startWorker();
    await page
      .locator('.render-control[data-render-status="succeeded"]')
      .waitFor({ timeout: 900_000 });
    const items = (await call('GET', base + '/renders')).body.items;
    return items[0];
  });
  assert.equal(job.status, 'succeeded');
  assert.ok(job.video.ready);

  // The MP4 is downloadable and correct.
  const file = await fetch(origin + job.downloadUrl, { headers: { Cookie: cookies } });
  assert.equal(file.status, 200);
  const mp4 = resolve(out, 'full-wizard-139.mp4');
  writeFileSync(mp4, Buffer.from(await file.arrayBuffer()));
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4], {
      encoding: 'utf8',
    }),
  );
  const v = probe.streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.codec_name, v.width, v.height], ['h264', 1920, 1080]);
  assert.ok(probe.streams.some((s) => s.codec_type === 'audio'));

  // The run is documented in the admin: production log in step 7 and as Markdown.
  await page.reload();
  const log = page.locator('.production-log[data-production-complete="true"]');
  await log.waitFor();
  await log.getByText(/^First MP4 [\d.]+ min after Create/).waitFor();
  for (const phase of ['create', 'topic', 'media', 'script', 'voice', 'render'])
    assert.ok(
      Number(await log.locator(`[data-phase="${phase}"]`).getAttribute('data-phase-actions')) > 0,
      'phase recorded: ' + phase,
    );
  const json = (await call('GET', base + '/production-log')).body;
  assert.equal(json.complete, true);
  assert.equal(json.mp4.renderId, job.id);
  assert.equal(json.totals.failures, 0);
  const md = await fetch(origin + base + '/production-log?format=md', {
    headers: { Cookie: cookies },
  });
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-type'), /^text\/markdown/);
  const markdown = await md.text();
  assert.match(markdown, new RegExp('^### Production log: ' + title));
  writeFileSync(resolve(out, 'production-log.md'), markdown);
  await page.screenshot({ path: resolve(out, 'production-log.png'), fullPage: true });

  // Guards and accessibility of the log.
  assert.equal((await call('GET', `/api/v1/projects/${randomUUID()}/production-log`)).status, 404);
  assert.equal((await call('GET', base + '/production-log?format=pdf')).status, 400);
  assert.equal((await call('GET', base + '/production-log?x=1')).status, 400);
  assert.equal((await call('POST', base + '/production-log', {})).status, 405);
  assert.equal((await fetch(origin + base + '/production-log')).status, 401);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await log.scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'no horizontal scroll at ' + width);
  }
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

  checks.push(
    `full path in ${timings.map((t) => `${t.step} ${t.seconds} s`).join(', ')}`,
    `topic "${topic.label}" selected in the UI; script v${script.version} approved; take ${take.id.slice(0, 8)} approved; ${fallbacks} documented media fallback(s); render ${job.id.slice(0, 8)} by the worker: H.264 1920×1080 with audio, ${Number(probe.format.duration).toFixed(1)} s`,
    `production log: complete, first MP4 ${json.totals.wallMinutes} min after Create (render ${json.totals.renderMinutes} min), ${json.entries.length} timeline entries, ${json.totals.failures} failures, paid cost ${json.totals.costEur.toFixed(4)} EUR (local stand-ins); Markdown export; guards 404/400/405/401; 1280/390 px; axe 0 serious`,
  );
  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks, timings, totals: json.totals }, null, 2) + '\n',
  );
  console.log('139 full wizard PASS:\n- ' + checks.join('\n- '));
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
