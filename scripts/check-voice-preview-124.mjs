// Roadmap 124: Voice Studio preview (wizard step 6) against the production build. A script is
// drafted and approved (local Gemini stand-in, no cost); every voice of every preset is
// played in the UI from a local Gemini TTS stand-in; repeated settings come from the cache,
// changed pace or delivery make a new, budgeted probe.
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
const out = resolve(repo, '.tmp-voice-preview-124-qa');
mkdirSync(out, { recursive: true });
const port = 3224;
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
    '124 runs only against the disposable bda_test database with synthetic credentials',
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
          modelVersion: 'fake-tts-124',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-124',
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
    title: 'Voice preview 124 ' + Date.now().toString(36),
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

  // 1. Before the script approval there is nothing to listen to.
  const early = await call('POST', voiceBase, {
    presetId: 'documentary_female',
    voiceId: 'Kore',
    language: 'en',
    speed: 1,
  });
  assert.equal(early.status, 409, early.text);
  assert.equal(early.body.error.code, 'script_not_approved');
  await page.goto(studio);
  await page.locator('[data-voice-no-script]').waitFor();
  assert.equal(await page.locator('[data-voice-listen]').isDisabled(), true);
  const approved = await call('POST', base + '/script/approval', {
    scriptVersion: ready.version,
    decision: 'approved',
  });
  assert.equal(approved.status, 201, approved.text);
  checks.push('before the script approval: POST 409 script_not_approved, Listen disabled');

  // 2. Acceptance: every selectable voice of every preset can be heard before it is chosen.
  const state = (await call('GET', voiceBase)).body;
  assert.equal(state.provider.status, 'ready');
  assert.equal(state.available.length, 4, JSON.stringify(state.hidden));
  assert.equal(state.script.approved, true);
  assert.match(state.script.excerpt.text, /^Within a single day/);
  await page.reload();
  await page.locator('[data-voice-excerpt]').waitFor();
  const heard = [];
  for (const preset of state.available) {
    await page.locator(`[data-preset="${preset.id}"] input`).check();
    for (const voice of [preset.voice, ...preset.alternatives]) {
      await page.locator('[data-voice-select]').selectOption(voice.id);
      const before = ttsCalls.length;
      await page.locator('[data-voice-listen]').click();
      await page
        .locator('[data-voice-notice]')
        .filter({ hasText: /preview ready|cache/ })
        .waitFor();
      const id = await page.locator('[data-voice-current]').getAttribute('data-voice-current');
      const audio = await page.evaluate(async (u) => {
        const r = await fetch(u, { credentials: 'same-origin' });
        const b = new Uint8Array(await r.arrayBuffer());
        return {
          status: r.status,
          type: r.headers.get('content-type'),
          tag: String.fromCharCode(...b.slice(0, 4)),
          size: b.length,
        };
      }, `${voiceBase}/${id}/audio`);
      assert.equal(audio.status, 200);
      assert.equal(audio.type, 'audio/wav');
      assert.equal(audio.tag, 'RIFF');
      assert.equal(audio.size, 44 + 28800);
      const playable = await page.evaluate(() => {
        const a = document.querySelector('[data-voice-current] audio');
        return new Promise((r) => {
          if (a.readyState >= 1) return r(a.duration);
          a.addEventListener('loadedmetadata', () => r(a.duration), { once: true });
          a.addEventListener('error', () => r(-1), { once: true });
        });
      });
      assert.ok(Math.abs(playable - 0.6) < 0.05, `${voice.id} plays (${playable})`);
      if (ttsCalls.length > before) {
        assert.equal(ttsCalls.at(-1).voice, voice.id);
        assert.match(ttsCalls.at(-1).text, /Within a single day/);
      }
      await page.locator('[data-voice-notice]').evaluate((n) => (n.textContent = ''));
      heard.push(preset.id + ':' + voice.id);
    }
  }
  const allVoices = state.available.flatMap((p) =>
    [p.voice, ...p.alternatives].map((v) => p.id + ':' + v.id),
  );
  assert.deepEqual(heard, allVoices);
  checks.push(
    `acceptance: all ${heard.length} selectable voices of ${state.available.length} presets played in step 6 (${[...new Set(heard.map((h) => h.split(':')[1]))].join(', ')})`,
  );

  // 3. Cache: the same settings are not paid for again; pace and delivery make a new probe.
  const calls = ttsCalls.length;
  const same = {
    presetId: 'documentary_female',
    voiceId: 'Kore',
    language: 'en',
    speed: 1,
    style: state.available[0].style,
  };
  const cached = await call('POST', voiceBase, same);
  assert.equal(cached.status, 200, cached.text);
  assert.equal(cached.body.cached, true);
  assert.equal(ttsCalls.length, calls, 'no provider call for a cached preview');
  const faster = await call('POST', voiceBase, { ...same, speed: 1.1 });
  assert.equal(faster.status, 201, faster.text);
  assert.equal(faster.body.preview.speed, 1.1);
  const calmer = await call('POST', voiceBase, { ...same, style: 'a hushed late-night narrator' });
  assert.equal(calmer.status, 201, calmer.text);
  assert.equal(ttsCalls.length, calls + 2);
  assert.match(ttsCalls.at(-1).text, /^Read aloud as a hushed late-night narrator/);
  const spend = await conn.pool.query(
    `SELECT count(*)::int AS n, sum(cost_eur)::float AS eur FROM tts_generations WHERE project_id = $1::uuid AND status = 'succeeded'`,
    [project.id],
  );
  assert.equal(spend.rows[0].n, ttsCalls.length);
  assert.ok(spend.rows[0].eur > 0);
  await page.reload();
  await page.locator('[data-preset="documentary_female"] input').check();
  await page.locator('[data-voice-listen]').click();
  await page.locator('[data-voice-notice]').filter({ hasText: 'Played from the cache' }).waitFor();
  checks.push(
    `cache: same settings 200 cached without a provider call; pace 1.10 and a new delivery 201 new probes; ${spend.rows[0].n} TTS calls logged (${spend.rows[0].eur.toFixed(6)} EUR, shared pot)`,
  );

  // 4. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#voice-studio-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `voice-studio-${width}.png`), fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(overflow, false, 'no horizontal scroll at ' + width);
  }
  await page.locator('.voice-cache:not(.voice-dictionary) summary').click();
  await page.locator('.voice-hidden').count();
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

  // 5. Guards.
  for (const [bad, field] of [
    [{ ...same, speed: 1.5 }, 'speed'],
    [{ ...same, voiceId: 'Puck' }, 'voiceId'],
    [{ ...same, language: 'de' }, 'language'],
    [{ ...same, extra: 1 }, 'extra'],
  ]) {
    const r = await call('POST', voiceBase, bad);
    assert.equal(r.status, 400, JSON.stringify(bad) + r.text);
    assert.equal(r.body.error.details.field, field);
  }
  assert.equal(
    (await call('POST', voiceBase, { ...same, presetId: 'radio_dj' })).body.error.code,
    'preset_unavailable',
  );
  const { project: other } = await createProject(conn, {
    title: 'Voice 124 other ' + Date.now().toString(36),
  });
  const foreign = await call(
    'GET',
    `/api/v1/projects/${other.id}/voice/previews/${cached.body.preview.id}/audio`,
  );
  assert.equal(foreign.status, 404);
  assert.equal((await call('DELETE', voiceBase)).status, 405);
  assert.equal(
    (await call('POST', `${voiceBase}/${cached.body.preview.id}/audio`, {})).status,
    405,
  );
  const anon = await fetch(origin + `${voiceBase}/${cached.body.preview.id}/audio`);
  assert.equal(anon.status, 401);
  const crossSite = await fetch(origin + voiceBase, {
    method: 'POST',
    headers: {
      Cookie: cookies,
      'content-type': 'application/json',
      origin: 'https://evil.example',
    },
    body: JSON.stringify(same),
  });
  assert.equal(crossSite.status, 403);
  checks.push(
    'bad pace/voice/language/field 400, unknown preset 409, foreign audio 404, wrong methods 405, anonymous 401, cross-site 403',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('124 voice preview PASS:\n- ' + checks.join('\n- '));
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
