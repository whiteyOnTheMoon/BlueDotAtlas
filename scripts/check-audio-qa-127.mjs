// Roadmap 127: audio QA against the production build. The local Gemini TTS stand-in returns
// clipped audio for one sentence; after the take the QA report flags exactly that segment as
// a problem before render (UI and API). Rewriting the sentence regenerates only that segment
// and the new report is clean.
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
const out = resolve(repo, '.tmp-audio-qa-127-qa');
mkdirSync(out, { recursive: true });
const port = 3227;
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
    '127 runs only against the disposable bda_test database with synthetic credentials',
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
      // The landfall sentence comes back hard-clipped: a defect the QA must catch.
      const clip = /landfall/.test(body.contents[0].parts[0].text);
      for (let i = 0; i < pcm.length / 2; i++) {
        const v = Math.sin((2 * Math.PI * 200 * i) / 24000);
        pcm.writeInt16LE(clip ? (v >= 0 ? 32767 : -32768) : Math.round(3000 * v), i * 2);
      }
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
          modelVersion: 'fake-tts-127',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-127',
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
    title: 'Audio QA 127 ' + Date.now().toString(36),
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
  const narration = base + '/voice/narration';
  const edit = async (op) => {
    const r = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op,
    });
    assert.ok(r.status === 201 || r.status === 200, r.text);
  };

  // 1. A take whose landfall segment is clipped.
  await page.goto(studio);
  await page.locator('[data-voice-excerpt]').waitFor();
  await page.locator('[data-narration-start]').click();
  await page
    .locator('[data-narration-notice]')
    .filter({ hasText: 'Narration ready' })
    .waitFor({ timeout: 60_000 });
  await page.reload();
  let state = (await call('GET', narration)).body;
  const take1 = state.latest;
  const landfall = take1.segments.find((s) => /landfall/.test(s.text));
  assert.ok(landfall, 'script has the landfall sentence');
  assert.ok(take1.qa, 'QA runs automatically after the take');
  assert.deepEqual(take1.qa.report.summary.flaggedSegments, [landfall.segmentId]);
  const flagged = take1.qa.report.segments.find((s) => s.segmentId === landfall.segmentId);
  assert.ok(flagged.findings.some((f) => f.code === 'clipping' && f.severity === 'issue'));
  for (const s of take1.qa.report.segments.filter((x) => x.segmentId !== landfall.segmentId)) {
    assert.ok(!s.findings.some((f) => f.severity === 'issue'), s.segmentId);
    assert.ok(
      s.analysis.integratedLufs > -30 && s.analysis.integratedLufs < -15,
      String(s.analysis.integratedLufs),
    );
    assert.ok(s.analysis.peakDb + s.gainDb <= -0.99, 'normalisation keeps the ceiling');
  }
  await page
    .locator(
      `[data-narration-segment="${landfall.segmentId}"][data-qa="issue"] [data-finding="clipping"]`,
    )
    .waitFor();
  await page.locator('[data-qa-blocks]').waitFor();
  assert.equal(await page.locator('[data-narration-segment][data-qa="issue"]').count(), 1);
  const stored = await conn.pool.query(
    `SELECT issues FROM audio_qa_reports WHERE take_id = $1::uuid`,
    [take1.id],
  );
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].issues, take1.qa.issues);
  assert.ok(take1.qa.issues >= 1);
  checks.push(
    `acceptance: the clipped landfall segment (${landfall.segmentId}) is flagged as a problem before render in API and UI; the other ${take1.totalSegments - 1} segments are clean and normalised to -16 LUFS under -1 dBFS`,
  );

  // 2. Re-check on demand keeps history.
  await page.locator('[data-qa-run]').click();
  await page
    .locator('[data-narration-notice]')
    .filter({ hasText: 'Audio checked again' })
    .waitFor();
  const reports = await conn.pool.query(
    `SELECT count(*)::int AS n FROM audio_qa_reports WHERE take_id = $1::uuid`,
    [take1.id],
  );
  assert.equal(reports.rows[0].n, 2);

  // 3. Rewrite the sentence; only that segment is regenerated and the report is clean.
  const doc = (await latest()).document;
  const scene = doc.sections.find((s) => s.segments.some((g) => g.id === landfall.segmentId));
  await edit({ op: 'reopen_section', sectionId: scene.id });
  await edit({
    op: 'edit_segment',
    segmentId: landfall.segmentId,
    text: 'It came ashore on 2 May, and rainfall reached 300 mm.',
  });
  await edit({ op: 'approve_section', sectionId: scene.id });
  const v = (await latest()).version;
  assert.equal(
    (await call('POST', base + '/script/approval', { scriptVersion: v, decision: 'approved' }))
      .status,
    201,
  );
  const before = ttsCalls.length;
  await page.reload();
  await page.locator('[data-narration-start]').click();
  await page
    .locator('[data-narration-notice]')
    .filter({ hasText: 'Narration ready' })
    .waitFor({ timeout: 60_000 });
  state = (await call('GET', narration)).body;
  assert.equal(ttsCalls.length - before, 1);
  assert.equal(state.latest.qa.issues, 0);
  await page.reload();
  await page.locator(`[data-take="${state.latest.id}"]`).waitFor();
  assert.equal(await page.locator('[data-narration-segment][data-qa="issue"]').count(), 0);
  assert.equal(await page.locator('[data-qa-blocks]').count(), 0);
  checks.push(
    're-check on demand stores a second report; after rewriting the sentence only that segment is regenerated (1 call) and the new report has 0 problems',
  );

  // 4. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#narration-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `audio-qa-${width}.png`), fullPage: true });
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
  const running = await conn.pool.query(
    `SELECT id FROM narration_takes WHERE project_id = $1::uuid ORDER BY created_at LIMIT 1`,
    [project.id],
  );
  assert.equal(
    (await call('POST', `${narration}/takes/${running.rows[0].id}/qa`, { x: 1 })).status,
    400,
  );
  const { project: other } = await createProject(conn, {
    title: 'Audio QA 127 other ' + Date.now().toString(36),
  });
  assert.equal(
    (await call('POST', `/api/v1/projects/${other.id}/voice/narration/takes/${take1.id}/qa`, {}))
      .status,
    404,
  );
  assert.equal((await call('GET', `${narration}/takes/${take1.id}/qa`)).status, 405);
  // 139 (DEC-175): a person may confirm a segment's clicks as clean after listening; the
  // confirmation is bound to the segment's audio and survives a re-check.
  const qaPath = `${narration}/takes/${take1.id}/qa`;
  assert.equal((await call('POST', qaPath, { confirmClicks: ['no-such-segment'] })).status, 400);
  assert.equal((await call('POST', qaPath, { confirmClicks: 'x' })).status, 400);
  const confirmed = await call('POST', qaPath, { confirmClicks: [landfall.segmentId] });
  assert.equal(confirmed.status, 201, confirmed.text);
  const kept = confirmed.body.qa.report.clicksConfirmed;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].segmentId, landfall.segmentId);
  const again = await call('POST', qaPath, {});
  assert.deepEqual(again.body.qa.report.clicksConfirmed, kept, 'kept on re-check');
  assert.ok(
    again.body.qa.report.segments
      .find((x) => x.segmentId === landfall.segmentId)
      .findings.some((f) => f.code === 'clipping' && f.severity === 'issue'),
    'clipping stays a problem; only clicks can be confirmed by ear',
  );
  checks.push(
    '1280/390 px, axe 0 serious; bad body 400, foreign take 404, wrong method 405; clicks confirmed by ear stay bound to the audio, clipping stays a problem',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('127 audio QA PASS:\n- ' + checks.join('\n- '));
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
