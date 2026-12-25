// Roadmap 139: the full production path end to end against the production build, measured:
// Create → Sources → Topic → Media → Script → Voice → Render → MP4, with the production log in
// step 7. Everything runs through the admin UI and the admin API with the editor's session (no
// database edits during the run). The facts come from "Extract facts" in step 3 (DEC-171): the
// report pages are read from a local fixture server, the stand-in LLM proposes facts with quotes,
// and only quotes that are really on the page become claims. News feed, pages, LLM and TTS are
// local stand-ins (no network, no cost); the render is the real Scene V1 render by the separate
// worker process.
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
// Report pages the fact extraction reads (as /<host>/<path>, see BDA_FACTS_TEST_PAGE_ORIGIN).
const PAGES = {
  'www.nhc.noaa.gov': [
    'Synthetic: sustained winds of Cyclone Marlin reached 185 km/h on Monday, the center said.',
    'Synthetic: warm ocean water fuels the cyclone, according to the latest advisory from the center.',
    'Synthetic: the cyclone formed east of the coast and moved slowly towards land.',
    'Synthetic: the cyclone made landfall on 15 December 2026 near the harbor town.',
    'Synthetic: rainfall reached 250 mm in one day at the coastal gauge.',
  ],
  'science.example.org': [
    'Synthetic: satellite images show a clear eye with a diameter of 30 km over the warm sea.',
  ],
  // Background pages (DEC-180): suggested by the stand-in LLM (USGS) and curated (NOAA).
  'www.usgs.gov': [
    'Synthetic: a tropical cyclone draws its energy from warm ocean water through evaporation.',
  ],
  'www.noaa.gov': [
    "Synthetic: forecasters rate a cyclone's strength by its maximum sustained wind speed.",
  ],
};
// The stand-in LLM answers the background prompts by their system text (DEC-180).
let pagesAnswer = '';
let backgroundAnswer = '';
const pageReads = [];
const fake = createServer((req, res) => {
  if (req.method === 'GET') {
    const host = req.url.split('/')[1];
    pageReads.push(host);
    if (!PAGES[host]) {
      res.writeHead(404, { 'content-type': 'text/html' });
      return res.end('<p>not found</p>');
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(
      `<!doctype html><html><body><nav><p>Navigation text that is long enough to be a paragraph.</p></nav><article><h1>Cyclone Marlin</h1>${PAGES[host].map((p) => '<p>' + p + '</p>').join('')}</article><footer><p>Footer text that is long enough to be a paragraph too.</p></footer></body></html>`,
    );
  }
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
    const text = raw.includes('You suggest explainer pages')
      ? pagesAnswer
      : raw.includes('You extract background facts')
        ? backgroundAnswer
        : modelAnswer;
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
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
  BDA_FACTS_TEST_PAGE_ORIGIN: `http://127.0.0.1:${fake.address().port}`,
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
      // No media provider calls in this run (no network); the wizard falls back to graphics.
      BDA_MEDIA_PROVIDERS_DISABLED: 'nasa_images,wikimedia_commons',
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
      'https://www.nhc.noaa.gov/marlin-',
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

  // 1. Create (UI, 159): "+ Create New Video" opens the production wizard; step 1 chooses
  // the topic, step 2 names the film (suggested from the topic).
  const title = 'QA 139 Cyclone Marlin ' + tag;
  const topics = (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters;
  const found = topics.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(found, 'cyclone topic built from both feeds');
  const projectId = await measure('1 Create', async () => {
    await page.getByRole('button', { name: '+ Create New Video', exact: true }).click();
    await page.waitForURL(/\/admin\/projects\/[a-f0-9-]{36}\/produce\/topic$/);
    const id = page.url().split('/').at(-3);
    const card = page.locator(`.guided-topic[data-topic-key="${found.key}"]`);
    await page.locator('.guided-topic').first().waitFor();
    await card.locator('[data-choose-topic]').click();
    await page.waitForURL('**/produce/title');
    assert.equal(await page.locator('#guided-title').inputValue(), found.label, 'title from topic');
    await page.locator('#guided-title').fill(title);
    await page.locator('[data-save-title]').click();
    await page.waitForURL('**/produce/research');
    await page.getByRole('heading', { name: title, level: 1 }).waitFor();
    return id;
  });
  const base = '/api/v1/projects/' + projectId;
  // A one-minute film keeps the synthetic render short.
  const brief = (await call('GET', base + '/brief')).body;
  const briefSet = await call('POST', base + '/brief', {
    title,
    language: 'en',
    targetMinutes: 1,
    note: null,
    expectedRevision: brief.revision,
  });
  assert.ok([200, 201].includes(briefSet.status), briefSet.text);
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

  // 3. Topic (UI): "Select Topic", then "Extract facts" reads the report pages and the
  // stand-in LLM proposes facts with quotes; "Accept updates" freezes them as snapshot v2.
  const topic = await measure('3 Topic', async () => {
    // The topic was chosen in wizard step 1: snapshot v1 exists already.
    await page.goto(step('discover-topics'));
    await page.locator('.research-handoff[data-handoff-snapshot="1"]').waitFor();
    // The LLM sees the pages as "A<n> ¶<k>"; NHC (institution, primary) is read first.
    const fact = (article, paragraph, quote, statement, kind, extra = {}) => ({
      article,
      paragraph,
      quote,
      statement,
      kind,
      value: null,
      unit: null,
      observedAt: null,
      observedUntil: null,
      ...extra,
    });
    modelAnswer = JSON.stringify({
      facts: [
        fact(
          'A1',
          1,
          'sustained winds of Cyclone Marlin reached 185 km/h',
          'Synthetic: sustained winds reached 185 km/h.',
          'measurement',
          { value: 185, unit: 'km/h' },
        ),
        fact(
          'A1',
          2,
          'warm ocean water fuels the cyclone',
          'Synthetic: warm ocean water fuels the cyclone.',
          'context',
        ),
        fact(
          'A1',
          3,
          'the cyclone formed east of the coast',
          'Synthetic: the cyclone formed east of the coast.',
          'event',
        ),
        fact(
          'A1',
          4,
          'the cyclone made landfall on 15 December 2026',
          'Synthetic: the cyclone made landfall on 15 December 2026.',
          'event',
          { observedAt: '2026-12-15' },
        ),
        // Wrong paragraph number: found in paragraph 5 by the check.
        fact(
          'A1',
          1,
          'rainfall reached 250 mm in one day',
          'Synthetic: rainfall reached 250 mm in one day.',
          'measurement',
          { value: 250, unit: 'mm' },
        ),
        // Secondary page: stored, but unverified (a key figure needs a primary source).
        fact(
          'A2',
          1,
          'a clear eye with a diameter of 30 km',
          'Synthetic: the eye had a diameter of 30 km.',
          'measurement',
          { value: 30, unit: 'km' },
        ),
        // Invented: not on any page, rejected.
        fact(
          'A1',
          2,
          'the strongest cyclone ever recorded in the region',
          'Synthetic: it was the strongest cyclone ever recorded.',
          'event',
        ),
        // Number not in the quote, rejected.
        fact(
          'A1',
          5,
          'rainfall reached 250 mm in one day',
          'Synthetic: rainfall reached 300 mm in one day.',
          'measurement',
          { value: 250, unit: 'mm' },
        ),
      ],
    });
    const panel = page.locator('[data-fact-extraction]');
    await panel.locator('[data-extract-facts]').click();
    await page
      .locator('[data-fact-extraction][data-facts-created], [data-extract-error]')
      .first()
      .waitFor({ timeout: 60_000 });
    if (await panel.locator('[data-extract-error]').count())
      throw new Error('extract: ' + (await panel.locator('[data-extract-error]').innerText()));
    assert.equal(await panel.getAttribute('data-facts-created'), '6');
    assert.equal(await panel.getAttribute('data-facts-supported'), '5');
    assert.equal(await panel.locator('[data-page-status="read"]').count(), 2);
    assert.match(await panel.locator('[data-extract-summary]').innerText(), /2 rejected/);
    assert.deepEqual(pageReads.slice(0, 2), ['www.nhc.noaa.gov', 'science.example.org']);
    const stored = (await call('GET', '/api/v1/claims?topicKey=' + found.key)).body;
    const rain = stored.claims.find((c) => c.statement.includes('250 mm'));
    assert.equal(rain.evidence[0].locator, 'paragraph 5');
    assert.equal(rain.evidence[0].kind, 'primary');
    assert.equal(rain.evidence[0].excerpt, 'rainfall reached 250 mm in one day');
    assert.equal(stored.claims.find((c) => c.statement.includes('30 km')).status, 'unverified');
    // A second run finds nothing new (same statements are recognized).
    const again = await call('POST', `/api/v1/topic-clusters/${found.key}/facts/extract`, {
      projectId,
    });
    assert.equal(again.status, 201, again.text);
    assert.equal(again.body.created.length, 0);
    assert.equal(again.body.duplicates, 6);
    checks.push(
      'step 3: Extract facts → 6 facts from 2 pages (5 primary, confirmed; 1 secondary, unverified), 2 invented/mismatched proposals rejected, rerun idempotent',
    );

    // Background knowledge (DEC-180): an own page, LLM suggestions (one unreachable, one
    // off-institution and dropped) and the curated pages; same quote check, kind context.
    pagesAnswer = JSON.stringify({
      pages: [
        { url: 'https://www.usgs.gov/water-science-school/cyclones', explains: 'energy' },
        { url: 'https://www.nasa.gov/missing-explainer', explains: 'missing' },
        { url: 'https://blog.example.com/cyclones', explains: 'not an institution' },
      ],
    });
    backgroundAnswer = JSON.stringify({
      facts: [
        fact(
          'A2',
          1,
          'a tropical cyclone draws its energy from warm ocean water through evaporation',
          'Synthetic: a tropical cyclone draws its energy from warm ocean water through evaporation.',
          'context',
        ),
        fact(
          'A3',
          1,
          "forecasters rate a cyclone's strength by its maximum sustained wind speed",
          "Synthetic: forecasters rate a cyclone's strength by its maximum sustained wind speed.",
          'context',
        ),
        fact(
          'A1',
          1,
          'satellite images show a clear eye',
          'Synthetic: satellite images can show the eye of a cyclone.',
          'context',
        ),
        fact(
          'A3',
          1,
          'cyclones always weaken within 24 hours over land',
          'Synthetic: cyclones always weaken within 24 hours over land.',
          'context',
        ),
      ],
    });
    const reads = pageReads.length;
    const bg = page.locator('[data-background-research]');
    await bg.locator('[data-background-urls]').fill('https://science.example.org/explainer');
    await bg.locator('[data-collect-background]').click();
    await page
      .locator('[data-background-research][data-background-created], [data-background-error]')
      .first()
      .waitFor({ timeout: 60_000 });
    if (await bg.locator('[data-background-error]').count())
      throw new Error('background: ' + (await bg.locator('[data-background-error]').innerText()));
    assert.equal(await bg.getAttribute('data-background-created'), '3');
    assert.equal(await bg.getAttribute('data-background-supported'), '2');
    assert.deepEqual(pageReads.slice(reads), [
      'science.example.org',
      'www.usgs.gov',
      'www.nasa.gov',
      'www.noaa.gov',
      'www.noaa.gov',
    ]);
    assert.equal(await bg.locator('[data-page-origin="own"][data-page-status="read"]').count(), 1);
    assert.equal(await bg.locator('[data-page-origin="suggested"]').count(), 2);
    assert.equal(
      await bg.locator('[data-page-origin="suggested"][data-page-status="read"]').count(),
      1,
    );
    assert.equal(await bg.locator('[data-page-origin="curated"]').count(), 2);
    assert.match(await bg.locator('[data-background-summary]').innerText(), /1 rejected/);
    const bgClaims = (await call('GET', '/api/v1/claims?topicKey=' + found.key)).body.claims;
    const energy = bgClaims.find((c) => c.statement.includes('draws its energy'));
    assert.equal(energy.kind, 'context');
    assert.equal(energy.status, 'supported');
    assert.equal(energy.evidence[0].kind, 'primary');
    assert.equal(
      bgClaims.find((c) => c.statement.includes('can show the eye')).status,
      'unverified',
    );
    checks.push(
      'step 3: Collect background knowledge → own page + 1 of 2 institution suggestions read (blog suggestion dropped, NASA 404) + 2 curated NOAA pages; 3 context facts (2 primary, confirmed), 1 invented rejected',
    );

    // Wizard research step (159): one click. News facts exist, so only background rounds
    // run: pages already read are skipped, the round finds nothing new and stops; the
    // material is frozen as snapshot v2 for the script.
    const known = pageReads.length;
    await page.goto(`${browserOrigin}/admin/projects/${projectId}/produce/research`);
    await page.locator('[data-start-research]').click();
    const result = page.locator('.guided-result[data-research-facts]');
    await result.waitFor({ timeout: 90_000 });
    assert.equal(await result.getAttribute('data-research-facts'), '7');
    assert.equal(await result.getAttribute('data-research-long-enough'), 'false');
    assert.ok(
      !pageReads.slice(known).includes('www.usgs.gov'),
      'a page that gave facts is not read again',
    );
    await page.locator('.guided-progress li[data-progress="skipped"]').first().waitFor();
    await page.locator('[data-research-next]').waitFor();
    await page.goto(step('discover-topics'));
    await page.locator('.research-handoff[data-handoff-snapshot="2"]').waitFor();
    await page.locator('.research-handoff[data-handoff-facts="7"]').waitFor();
    checks.push(
      'wizard research (159): one click skips the existing report facts, a background round reads no page twice and stops without new facts; snapshot v2 with 7 facts, honestly marked as shorter than 8 minutes',
    );
    return found;
  });

  // 5. Script (wizard, DEC-182): one action writes it (outline, narration, expansion of short
  // scenes, visual intents), one action approves it (all scenes, then the version).
  const script = await measure('5 Script', async () => {
    await page.goto(`${browserOrigin}/admin/projects/${projectId}/produce/script`);
    await page.locator('[data-write-script]').waitFor();
    // The stand-in LLM needs the chapters to answer, so the free outline is drafted first
    // (the wizard keeps an outline that matches the latest research).
    const drafted = await call('POST', base + '/outline/draft', { parentVersion: null });
    assert.ok([200, 201].includes(drafted.status), drafted.text);
    const chapters = (await call('GET', base + '/outline')).body.latest.outline.chapters;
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
    await page.locator('[data-write-script]').click();
    const result = page.locator('.guided-result[data-guided-script]');
    await result.waitFor({ timeout: 120_000 });
    const progress = await page.locator('.guided-progress').innerText();
    assert.match(progress, /Chapters planned/);
    assert.match(progress, /Narration written/);
    assert.match(progress, /\d+ short scene\(s\) expanded/);
    assert.match(progress, /Script ready to read/);
    const latest = async () => (await call('GET', base + '/script')).body.latest;
    const intents = (await call('GET', base + '/script/visual-intents')).body;
    assert.equal(
      intents.scriptVersion,
      (await latest()).version,
      'visual intents on the latest version',
    );
    assert.equal(
      await page.locator('[data-guided-scene]').count(),
      (await latest()).document.sections.length,
      'the whole script is shown to read',
    );
    assert.equal(await result.getAttribute('data-open-issues'), '0');
    await page.locator('[data-approve-script]').click();
    await page.locator('.guided-result[data-script-approved="true"]').waitFor({ timeout: 60_000 });
    await page.locator('[data-script-next]').waitFor();
    const approval = (await call('GET', base + '/script/approval')).body;
    assert.equal(approval.approval.approved, true);
    assert.equal(approval.approval.record.scriptVersion, (await latest()).version);
    checks.push(
      `step 5 (wizard): "Write script" plans ${chapters.length} chapters, writes the narration, expands short scenes and fills visual intents (v${(await latest()).version}); the whole text is shown; one "Approve script" approves all scenes and the version`,
    );
    return latest();
  });

  // 5b. Media (wizard step 5, DEC-183): "Find media" runs the media jobs; the providers are off
  // here (no network), so no footage exists and "Use these media" documents a renderer-built
  // graphic for every searched scene. The clip-runs-on path is covered by core 159 tests.
  const fallbacks = await measure('4 Media', async () => {
    await page.goto(`${browserOrigin}/admin/projects/${projectId}/produce/media`);
    await page.locator('[data-find-media]').click();
    await page
      .locator('.guided-progress li[data-progress="done"]', { hasText: 'Media plan ready' })
      .waitFor({ timeout: 120_000 });
    const result = page.locator('.guided-result[data-guided-media]');
    assert.equal(await result.getAttribute('data-media-ready'), 'false');
    const graphics = Number(await result.getAttribute('data-media-graphics'));
    assert.ok(graphics > 0, 'scenes without footage get a graphic');
    await page.locator('[data-use-media]').click();
    await page.locator('.guided-result[data-media-ready="true"]').waitFor({ timeout: 60_000 });
    await page.locator('[data-media-next]').waitFor();
    const report = (await call('GET', base + '/media-coverage')).body.report;
    const documented = report.scenes.filter((x) => x.fallback?.kind === 'generated_graphic');
    assert.equal(documented.length, graphics, 'one documented fallback per scene without footage');
    assert.equal(report.summary.gaps, 0, 'no coverage gap left');
    checks.push(
      `step 5 (wizard): "Find media" runs the media jobs; "Use these media" documents ${graphics} renderer-built graphic(s) for scenes without footage; coverage has no gap`,
    );
    return graphics;
  });

  // 6. Voice (wizard step 6, DEC-184): "Create narration" speaks the script with the local TTS
  // stand-in, "Approve voice" approves the take; "Generate video →" starts step 7 by itself.
  const take = await measure('6 Voice', async () => {
    await page.goto(`${browserOrigin}/admin/projects/${projectId}/produce/voice`);
    await page.locator('[data-create-narration]').click();
    const result = page.locator('.guided-result[data-guided-voice]');
    await result.waitFor({ timeout: 300_000 });
    assert.equal(await result.getAttribute('data-voice-blockers'), '0');
    await page.locator('[data-approve-voice]').click();
    await page.locator('.guided-result[data-voice-approved="true"]').waitFor({ timeout: 60_000 });
    const approval = (await call('GET', base + '/voice/approval')).body;
    assert.equal(approval.status, 'current');
    const t = (await call('GET', base + '/voice/narration')).body.latest;
    assert.equal(t.status, 'succeeded');
    assert.equal(approval.approval.takeId, t.id);
    checks.push(
      `step 6 (wizard): "Create narration" speaks ${t.totalSegments} segments; one "Approve voice" approves take ${t.id.slice(0, 8)}`,
    );
    return t;
  });

  // 7. Video (wizard step 7): "Generate video →" saves the scene plan, runs the checks and
  // queues the render in one action; the separate worker renders the MP4.
  const job = await measure('7 Render', async () => {
    await page.locator('[data-voice-next]').click();
    await page.waitForURL(/\/produce\/video$/);
    await page.locator('.render-control[data-render-status="queued"]').waitFor({ timeout: 60_000 });
    const plan = (await call('GET', base + '/scene-plan')).body;
    assert.ok(plan.saved.latest, 'the scene plan was saved by "Generate video"');
    startWorker();
    await page
      .locator('.render-control[data-render-status="succeeded"]')
      .waitFor({ timeout: 900_000 });
    const items = (await call('GET', base + '/renders')).body.items;
    checks.push(
      'step 7 (wizard): "Generate video →" saves the scene plan, passes the preflight and queues the render without another click',
    );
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
  await page.getByText('Scene plan, render checks and production log').click();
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

  // 8. Publish package (wizard step 8, roadmap 141): proposal from the film, thumbnail from a
  // frame of the film in the approved template, one "Approve package". Nothing is uploaded.
  const pkg = await measure('8 Package', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${browserOrigin}/admin/projects/${projectId}/produce/video`);
    await page.locator('[data-video-next]').click();
    await page.waitForURL(/\/produce\/publish$/);
    const box = page.locator('.guided-result[data-guided-publish]');
    await box.waitFor({ timeout: 60_000 });
    const proposal = (await call('GET', base + '/publish')).body;
    assert.equal(proposal.render.jobId, job.id);
    assert.ok(proposal.proposal.title.length > 0);
    assert.match(proposal.proposal.description, /Made with BlueDotAtlas/);
    assert.deepEqual(proposal.issues, []);
    assert.equal(await page.locator('[data-publish-title]').inputValue(), proposal.proposal.title);
    await page.locator('[data-thumb-frame]').first().waitFor({ timeout: 60_000 });
    const frames = await page.locator('[data-thumb-frame]').count();
    await page.locator(`[data-thumb-frame="${frames - 1}"]`).click();
    await page.locator('img[data-thumb-ready="new"]').waitFor({ timeout: 30_000 });
    await page.locator('[data-publish-tags]').fill('Synthetic, CI test, BlueDotAtlas');
    await page.locator('[data-approve-package]').click();
    await page.locator('.guided-result[data-publish-approved="true"]').waitFor({ timeout: 60_000 });
    const saved = (await call('GET', base + '/publish')).body.saved;
    assert.equal(saved.status, 'approved');
    assert.equal(saved.current, true);
    assert.deepEqual(saved.tags, ['Synthetic', 'CI test', 'BlueDotAtlas']);
    const jpeg = await fetch(origin + saved.thumbnailUrl, { headers: { Cookie: cookies } });
    assert.equal(jpeg.status, 200);
    assert.equal(jpeg.headers.get('content-type'), 'image/jpeg');
    const thumbFile = resolve(out, 'thumbnail-141.jpg');
    writeFileSync(thumbFile, Buffer.from(await jpeg.arrayBuffer()));
    const t = JSON.parse(
      execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', thumbFile], {
        encoding: 'utf8',
      }),
    ).streams[0];
    assert.deepEqual([t.width, t.height], [1280, 720]);
    // Guards: hard YouTube limits, version conflict, wrong type, anonymous.
    const limit = await call('POST', base + '/publish', {
      title: 'x'.repeat(101),
      description: 'd',
      tags: [],
      expectedVersion: saved.version,
    });
    assert.equal(limit.status, 400);
    assert.equal(limit.body.error.code, 'package_limits');
    const conflict = await call('POST', base + '/publish', {
      title: 'A title',
      description: 'd',
      tags: [],
      expectedVersion: 0,
    });
    assert.equal(conflict.status, 409);
    assert.equal((await fetch(origin + base + '/publish')).status, 401);
    assert.equal((await call('DELETE', base + '/publish')).status, 405);
    await page.screenshot({ path: resolve(out, 'publish-141.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'publish step without horizontal scroll at 390 px');
    checks.push(
      `step 8 (wizard): the package proposes title, description (${proposal.proposal.chapters.length} chapters, ${proposal.proposal.sources.length} sources, ${proposal.proposal.credits.length} credits) and ${proposal.proposal.tags.length} tags from the film; a frame of the film becomes the 1280×720 JPEG thumbnail; one "Approve package" stores v${saved.version}; limits 400, conflict 409, anonymous 401, DELETE 405; 390 px`,
    );
    return saved;
  });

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
