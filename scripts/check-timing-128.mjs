// Roadmap 128: timestamps, scene timeline and subtitles against the production build. The
// local Gemini TTS stand-in "speaks" each word as a burst whose length depends on the word,
// with pauses at punctuation, and remembers the true word times. The aligned word times, the
// live subtitle and the active scene in the studio must follow that audio.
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
const out = resolve(repo, '.tmp-timing-128-qa');
mkdirSync(out, { recursive: true });
const port = 3228;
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
    '128 runs only against the disposable bda_test database with synthetic credentials',
  );
}

// A local stand-in for the Gemini endpoints (text and speech): no network, no cost.
let modelAnswer = '';
const ttsCalls = [];
/** True word times (relative to the segment) per spoken text. */
const spoken = new Map();
/** Word bursts (length by letters), 30 ms between words, pauses at punctuation. */
function speak(text) {
  const rate = 24000;
  const words = [];
  let t = 0.08;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const d = 0.12 + 0.045 * w.replace(/[^\p{L}\p{N}]/gu, '').length;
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
          modelVersion: 'fake-tts-128',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-128',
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
    title: 'Timing 128 ' + Date.now().toString(36),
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
  for (const s of (await latest()).document.sections) {
    const r = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op: { op: 'approve_section', sectionId: s.id },
    });
    assert.ok(r.status === 201 || r.status === 200, r.text);
  }
  const ready = await latest();
  const approved = await call('POST', base + '/script/approval', {
    scriptVersion: ready.version,
    decision: 'approved',
  });
  assert.equal(approved.status, 201, approved.text);
  const studio = browserOrigin + '/admin/projects/' + project.id + '/studio/voice-studio';
  const narration = base + '/voice/narration';

  // 1. A take; timing is available once it is finished.
  await page.goto(studio);
  await page.locator('[data-voice-excerpt]').waitFor();
  await page.locator('[data-narration-start]').click();
  await page
    .locator('[data-narration-notice]')
    .filter({ hasText: 'Narration ready' })
    .waitFor({ timeout: 60_000 });
  const take = (await call('GET', narration)).body.latest;
  const takeUrl = `${narration}/takes/${take.id}`;
  const t = await call('GET', takeUrl + '/timing');
  assert.equal(t.status, 200, t.text);
  const { timing, cues, qa } = t.body;
  assert.equal(timing.segments.length, take.totalSegments);
  assert.equal(timing.sections.length, new Set(take.segments.map((s) => s.sectionId)).size);
  assert.deepEqual(
    timing.sections.map((s) => s.sectionId),
    [...new Set(take.segments.map((s) => s.sectionId))],
    'scene order follows the script',
  );

  // 2. Word times follow the audio (segments whose spoken text equals the script text).
  let compared = 0;
  let worst = 0;
  for (const seg of timing.segments) {
    const truth = spoken.get(seg.text);
    if (!truth) continue;
    assert.equal(seg.words.length, truth.length);
    seg.words.forEach((w, i) => {
      assert.equal(w.text, truth[i].text);
      worst = Math.max(worst, Math.abs(w.start - (seg.start + truth[i].start)));
      compared++;
    });
    for (let i = 0; i < truth.length - 1; i++)
      if (/[.,!?;:]$/.test(truth[i].text))
        assert.ok(
          Math.abs(seg.words[i + 1].start - (seg.start + truth[i + 1].start)) < 0.05,
          'the word after a pause starts with the audio',
        );
  }
  assert.ok(compared >= 25, 'compared ' + compared + ' words');
  assert.ok(worst < 0.2, `worst word start error ${worst.toFixed(3)} s`);
  assert.equal(qa.summary.issues, 0, JSON.stringify(qa.findings));
  assert.equal(
    cues.map((c) => c.lines.join(' ')).join(' '),
    timing.segments.map((s) => s.text).join(' '),
  );
  checks.push(
    `${compared} words aligned to the audio (worst start error ${worst.toFixed(3)} s, words after a pause < 50 ms); ${timing.sections.length} scenes in script order; ${cues.length} cues, subtitle QA 0 problems`,
  );

  // 3. Files: timestamps.json, subtitles.vtt/.srt, assembled audio.
  const vtt = await fetch(origin + takeUrl + '/subtitles.vtt', { headers: { Cookie: cookies } });
  assert.equal(vtt.status, 200);
  assert.match(vtt.headers.get('content-type'), /^text\/vtt/);
  const vttText = await vtt.text();
  assert.ok(vttText.startsWith('WEBVTT\n\n1\n00:00:'));
  assert.equal((vttText.match(/ --> /g) ?? []).length, cues.length);
  const srtRes = await fetch(origin + takeUrl + '/subtitles.srt', { headers: { Cookie: cookies } });
  const srtText = await srtRes.text();
  assert.equal(srtRes.status, 200);
  assert.match(srtText, /^1\n00:00:\d\d,\d{3} --> 00:00:\d\d,\d{3}\n/);
  const ts = await fetch(origin + takeUrl + '/timestamps.json', { headers: { Cookie: cookies } });
  assert.match(ts.headers.get('content-disposition'), /attachment; filename="timestamps.json"/);
  const tsJson = await ts.json();
  assert.equal(tsJson.version, 'narration-timing-128-v1');
  assert.equal(tsJson.segments[0].words.length, timing.segments[0].words.length);
  const wav = await fetch(origin + takeUrl + '/audio.wav', { headers: { Cookie: cookies } });
  const wavBytes = new Uint8Array(await wav.arrayBuffer());
  assert.equal(wav.status, 200);
  assert.equal((wavBytes.length - 44) / 2, Math.round(timing.durationSeconds * 24000));
  checks.push(
    'timestamps.json, subtitles.vtt (text/vtt), subtitles.srt and the assembled take audio (exact timeline length) download',
  );

  // 4. Acceptance in the studio: seeking the take moves the live subtitle and the active scene.
  await page.reload();
  await page.locator('[data-timing]').waitFor();
  assert.equal(await page.locator('[data-timeline-section]').count(), timing.sections.length);
  const audio = page.locator('[data-take-audio]');
  await page.waitForFunction(() => {
    const a = document.querySelector('[data-take-audio]');
    return a && a.readyState >= 1;
  });
  const picks = [timing.segments[0], timing.segments[3], timing.segments.at(-1)];
  for (const seg of picks) {
    const word = seg.words[Math.floor(seg.words.length / 2)];
    const at = (word.start + word.end) / 2;
    await audio.evaluate((a, s) => {
      a.currentTime = s;
    }, at);
    const cue = cues.find((c) => at >= c.start && at < c.end);
    await page.locator(`[data-live-cue="${cue.index}"]`).waitFor();
    await page.locator(`[data-live-word="${word.text}"]`).waitFor();
    await page.locator(`[data-timeline-section="${seg.sectionId}"][data-active="true"]`).waitFor();
    const shown = await page.locator('[data-live-cue]').innerText();
    assert.ok(shown.replace(/\s+/g, ' ').includes(word.text), `${word.text} in "${shown}"`);
  }
  // Between two scenes nothing is subtitled.
  const gapAt = (timing.sections[0].end + timing.sections[1].start) / 2;
  await audio.evaluate((a, s) => {
    a.currentTime = s;
  }, gapAt);
  await page.locator('[data-live-cue=""]').waitFor();
  checks.push(
    'acceptance: seeking the assembled take shows the cue with the spoken word and highlights its scene (3 scenes checked); the gap between scenes shows no subtitle',
  );

  // 4. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#narration-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `timing-${width}.png`), fullPage: true });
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

  // 5. Guards.
  const { project: other } = await createProject(conn, {
    title: 'Timing 128 other ' + Date.now().toString(36),
  });
  assert.equal(
    (await call('GET', `/api/v1/projects/${other.id}/voice/narration/takes/${take.id}/timing`))
      .status,
    404,
  );
  assert.equal((await call('GET', `${takeUrl}/subtitles.vtt?x=1`)).status, 400);
  assert.equal((await call('POST', `${takeUrl}/timing`, {})).status, 405);
  assert.equal((await call('GET', `${narration}/takes/not-a-uuid/timing`)).status, 400);
  checks.push(
    '1280/390 px, axe 0 serious; foreign take 404, query 400, wrong method 405, bad id 400',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('128 timing PASS:\n- ' + checks.join('\n- '));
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
