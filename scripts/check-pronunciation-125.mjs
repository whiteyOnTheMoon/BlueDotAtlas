// Roadmap 125: pronunciation dictionary against the production build. Test words (agency,
// science term, coordinates, units) reach the voice rewritten and are played in step 6
// (local Gemini TTS stand-in, no cost); an override for one video changes what that video's
// voice receives, other videos keep the default; removing it restores the default.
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
const out = resolve(repo, '.tmp-pronunciation-125-qa');
mkdirSync(out, { recursive: true });
const port = 3225;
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
    '125 runs only against the disposable bda_test database with synthetic credentials',
  );
}

// A local stand-in for the Gemini endpoints (text and speech): no network, no cost.
let modelAnswer = '';
const ttsCalls = [];
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.includes('-tts:')) {
      const body = JSON.parse(raw);
      const voice = body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;
      ttsCalls.push({ voice, text: body.contents[0].parts[0].text });
      // 0.6 s of a quiet tone, PCM16 mono 24 kHz.
      const pcm = Buffer.alloc(28800);
      for (let i = 0; i < pcm.length / 2; i++)
        pcm.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 200 * i) / 24000)), i * 2);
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
          modelVersion: 'fake-tts-125',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-125',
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
    title: 'Pronunciation 125 ' + Date.now().toString(36),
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
  for (const s of (await latest()).document.sections) {
    const r = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op: { op: 'approve_section', sectionId: s.id },
    });
    assert.ok(r.status === 201 || r.status === 200, r.text);
  }
  const ready = await latest();
  const voiceBase = base + '/voice/previews';
  const studio = browserOrigin + '/admin/projects/' + project.id + '/studio/voice-studio';

  const approved = await call('POST', base + '/script/approval', {
    scriptVersion: ready.version,
    decision: 'approved',
  });
  assert.equal(approved.status, 201, approved.text);
  const pron = base + '/voice/pronunciations';

  // 1. Defaults apply; the voice receives the rewritten test words.
  const dict = (await call('GET', pron)).body;
  assert.equal(dict.projectVersion, null);
  assert.ok(dict.defaults.some((e) => e.term === 'NOAA'));
  const phrase = 'NOAA tracked Otis and El Niño near 15.2°N at 250 km/h.';
  const dry = await call('POST', pron + '/test', { text: phrase });
  assert.equal(dry.status, 200, dry.text);
  assert.equal(
    dry.body.spokenText,
    'Noah tracked Otis and El Neen-yo near 15.2 degrees north at 250 kilometres per hour.',
  );
  await page.goto(studio);
  await page.locator('[data-voice-excerpt]').waitFor();
  await page.locator('[data-pronunciation-phrase]').fill(phrase);
  await page.locator('[data-pronunciation-check]').click();
  await page.locator('[data-pronunciation-spoken]').filter({ hasText: 'Noah tracked' }).waitFor();
  const listen = async (expect) => {
    const before = ttsCalls.length;
    await page.locator('[data-pronunciation-notice]').evaluate((n) => (n.textContent = ''));
    await page.locator('[data-pronunciation-listen]').click();
    await page
      .locator('[data-pronunciation-notice]')
      .filter({ hasText: /spoken|cache/ })
      .waitFor();
    await page.locator('[data-pronunciation-spoken]').filter({ hasText: expect }).waitFor();
    const duration = await page.evaluate(() => {
      const a = document.querySelector('[data-pronunciation-audio]');
      return new Promise((r) => {
        if (a.readyState >= 1) return r(a.duration);
        a.addEventListener('loadedmetadata', () => r(a.duration), { once: true });
        a.addEventListener('error', () => r(-1), { once: true });
      });
    });
    assert.ok(Math.abs(duration - 0.6) < 0.05, 'test phrase plays');
    return ttsCalls.length > before ? ttsCalls.at(-1) : null;
  };
  const first = await listen('Noah tracked');
  assert.equal(first.voice, 'Kore');
  assert.match(
    first.text,
    /Noah tracked Otis and El Neen-yo near 15\.2 degrees north at 250 kilometres per hour\.$/,
  );
  checks.push(
    'acceptance (defaults): NOAA → Noah, El Niño → El Neen-yo, 15.2°N → degrees north, km/h → kilometres per hour reach the voice and play in step 6',
  );

  // 2. Override for this video in the UI: NOAA spelled out, Otis added.
  for (const [term, say] of [
    ['NOAA', 'N O A A'],
    ['Otis', 'Oh-tis'],
  ]) {
    await page.locator('[data-pronunciation-term]').fill(term);
    await page.locator('[data-pronunciation-say]').fill(say);
    await page.locator('[data-pronunciation-save]').click();
    await page
      .locator('[data-pronunciation-notice]')
      .filter({ hasText: `Saved: ${term}` })
      .waitFor();
  }
  await page.locator('.voice-dictionary summary').click();
  await page.locator('[data-pronunciation-entry="NOAA"][data-source="project"]').waitFor();
  const second = await listen('N O A A tracked Oh-tis');
  assert.ok(second, 'a changed rule makes a new probe');
  assert.match(second.text, /N O A A tracked Oh-tis and El Neen-yo/);
  const own = (await call('GET', pron)).body;
  assert.equal(own.projectVersion, 2);
  assert.equal(own.effective.filter((e) => e.term === 'NOAA').length, 1);
  const { project: other } = await createProject(conn, {
    title: 'Pronunciation 125 other ' + Date.now().toString(36),
  });
  const otherDry = await call('POST', `/api/v1/projects/${other.id}/voice/pronunciations/test`, {
    text: phrase,
  });
  assert.match(otherDry.body.spokenText, /^Noah tracked Otis/);
  checks.push(
    'override per video in the UI (NOAA → N O A A, Otis → Oh-tis, version 2): new probe with the new words; another video keeps the default',
  );

  // 3. The same phrase and rules come from the cache; the script preview follows the rules.
  const callsBefore = ttsCalls.length;
  const again = await call('POST', pron + '/test', {
    text: phrase,
    listen: true,
    presetId: 'documentary_female',
    voiceId: 'Kore',
    language: 'en',
    speed: 1,
    style: 'a warm, engaging documentary narrator, calm but with quiet suspense',
  });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.cached, true);
  assert.equal(ttsCalls.length, callsBefore);
  const scriptProbe = await call('POST', base + '/voice/previews', {
    presetId: 'documentary_male',
    voiceId: 'Charon',
    language: 'en',
    speed: 1,
  });
  assert.equal(scriptProbe.status, 201, scriptProbe.text);
  assert.equal(scriptProbe.body.preview.purpose, 'script');
  assert.match(ttsCalls.at(-1).text, /one hundred kilometres per hour/);
  checks.push(
    'same phrase and rules: 200 from the cache without a provider call; script preview goes through the same rules',
  );

  // 4. Remove the override: the default returns.
  await page.getByRole('button', { name: 'Remove NOAA' }).click();
  await page
    .locator('[data-pronunciation-notice]')
    .filter({ hasText: 'Removed the entry for NOAA' })
    .waitFor();
  await page.locator('[data-pronunciation-entry="NOAA"][data-source="default"]').waitFor();
  const back = await call('POST', pron + '/test', { text: 'NOAA' });
  assert.equal(back.body.spokenText, 'Noah');
  checks.push('removing the override restores the default (version 3)');

  // 5. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#pronunciation-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `pronunciation-${width}.png`), fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    if (overflow)
      console.log(
        await page.evaluate(() =>
          [...document.querySelectorAll('body *')]
            .filter(
              (e) =>
                e.getBoundingClientRect().right > window.innerWidth + 1 &&
                !e.closest('.pronunciation-scroll'),
            )
            .slice(-6)
            .map(
              (e) =>
                e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right),
            )
            .join('\n'),
        ),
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
  checks.push('1280/390 px without horizontal scroll; axe WCAG 2.1 AA: 0 serious');

  // 6. Guards.
  for (const bad of [
    { parentVersion: 3, entries: [{ term: 'a', say: '<speak>', kind: 'term' }] },
    { parentVersion: 3, entries: [{ term: 'a', say: 'b', kind: 'magic' }] },
    { parentVersion: 3, entries: 'x' },
    { parentVersion: 3, entries: [], x: 1 },
  ])
    assert.equal((await call('POST', pron, bad)).status, 400, JSON.stringify(bad));
  assert.equal(
    (await call('POST', pron, { parentVersion: 1, entries: [] })).body.error.code,
    'version_conflict',
  );
  assert.equal((await call('POST', pron + '/test', { text: 'x'.repeat(301) })).status, 400);
  assert.equal((await call('POST', pron + '/test', { text: 'NOAA', listen: true })).status, 400);
  assert.equal((await call('GET', pron + '/test')).status, 405);
  assert.equal((await call('DELETE', pron)).status, 405);
  assert.equal((await fetch(origin + pron)).status, 401);
  checks.push(
    'unsafe/unknown entries 400, stale version 409, long phrase 400, listen without voice 400, wrong methods 405, anonymous 401',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('125 pronunciation PASS:\n- ' + checks.join('\n- '));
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
