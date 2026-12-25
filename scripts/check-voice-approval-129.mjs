// Roadmap 129: VoiceApproval and TimelineUpdate against the production build. The local
// Gemini TTS stand-in speaks words as bursts (slower for the voice Charon) and clips the
// landfall sentence. A take with an audio problem cannot be approved; the renderer input
// (GET …/voice/approved-narration) is always the current approval only: never a newer,
// unapproved take, never after a script change or a revocation. Approving a new voice
// updates the timeline and marks the scenes whose length changed for review.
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
const out = resolve(repo, '.tmp-voice-approval-129-qa');
mkdirSync(out, { recursive: true });
const port = 3229;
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
    '129 runs only against the disposable bda_test database with synthetic credentials',
  );
}

// A local stand-in for the Gemini endpoints (text and speech): no network, no cost.
let modelAnswer = '';
const ttsCalls = [];
/** True word times (relative to the segment) per spoken text. */
const spoken = new Map();
/** Word bursts (length by letters), 30 ms between words, pauses at punctuation. */
function speak(text, scale = 1, clip = false) {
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
      // The landfall sentence comes back hard-clipped: an audio problem.
      pcm.writeInt16LE(clip ? (v >= 0 ? 32767 : -32768) : Math.round(v), i * 2);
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
      const { pcm, words } = speak(said, voice === 'Charon' ? 1.3 : 1, /landfall/.test(said));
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
          modelVersion: 'fake-tts-129',
        }),
      );
    }
    res.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: modelAnswer }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 400, thoughtsTokenCount: 0 },
        modelVersion: 'fake-gemini-129',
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
    title: 'Voice approval 129 ' + Date.now().toString(36),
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
  const edit = async (op) => {
    const r = await call('POST', base + '/script/edit', {
      parentVersion: (await latest()).version,
      op,
    });
    assert.ok(r.status === 201 || r.status === 200, r.text);
  };
  const approveScript = async () => {
    const r = await call('POST', base + '/script/approval', {
      scriptVersion: (await latest()).version,
      decision: 'approved',
    });
    assert.equal(r.status, 201, r.text);
  };
  for (const s of (await latest()).document.sections)
    await edit({ op: 'approve_section', sectionId: s.id });
  await approveScript();
  const studio = browserOrigin + '/admin/projects/' + project.id + '/studio/voice-studio';
  const renderStep = browserOrigin + '/admin/projects/' + project.id + '/studio/video-production';
  const narration = base + '/voice/narration';
  const approvalUrl = base + '/voice/approval';
  const forRender = () => call('GET', base + '/voice/approved-narration');
  const startTake = async () => {
    await page.goto(studio);
    await page.locator('[data-voice-excerpt]').waitFor();
    await page.locator('[data-narration-start]').click();
    await page
      .locator('[data-narration-notice]')
      .filter({ hasText: 'Narration ready' })
      .waitFor({ timeout: 60_000 });
    return (await call('GET', narration)).body.latest;
  };
  const approveInUi = async (take) => {
    await page.goto(studio);
    await page.locator(`[data-candidate="${take.id}"]`).waitFor();
    await page.locator('[data-voice-approve]').click();
    await page.locator('[data-approval-notice]').filter({ hasText: 'approved' }).waitFor();
    await page.locator(`[data-approved-take="${take.id}"]`).waitFor();
  };

  // 1. A take with an audio problem is a note (159, DEC-186), not a blocker: the editor listens
  // and decides. Until someone approves, nothing reaches the renderer.
  const takeA = await startTake();
  assert.ok(takeA.qa.issues >= 1, 'the clipped landfall segment is flagged by audio QA');
  await page.reload();
  await page.locator('[data-approval-note="audio_qa_issues"]').waitFor();
  assert.equal(await page.locator('[data-approval-blocker="audio_qa_issues"]').count(), 0);
  assert.equal(await page.locator('[data-voice-approve]').isDisabled(), false);
  const candidate = (await call('GET', approvalUrl)).body.candidate;
  assert.deepEqual(candidate.blockers, []);
  assert.ok(candidate.notes.some((n) => n.code === 'audio_qa_issues'));
  let render = await forRender();
  assert.equal(render.status, 409);
  assert.equal(render.body.error.code, 'no_approved_narration');
  await page.goto(renderStep);
  await page.locator('[data-render-narration="missing"]').waitFor();
  checks.push(
    'a take with an audio QA finding shows it as a note (button enabled, no blocker; 159); without an approval the render input is 409 and step 7 shows "No approved narration"',
  );

  // 2. Fix the sentence, new take, approve it in the UI: the renderer gets exactly that take.
  const doc = (await latest()).document;
  const landfall = doc.sections
    .flatMap((s) => s.segments.map((g) => ({ s, g })))
    .find(({ g }) => /landfall/.test(g.text));
  await edit({ op: 'reopen_section', sectionId: landfall.s.id });
  await edit({
    op: 'edit_segment',
    segmentId: landfall.g.id,
    text: 'It came ashore on 2 May, and rainfall reached 300 mm.',
  });
  await edit({ op: 'approve_section', sectionId: landfall.s.id });
  await approveScript();
  const takeB = await startTake();
  assert.equal(takeB.qa.issues, 0);
  await approveInUi(takeB);
  await page.locator('[data-timeline-first]').waitFor();
  render = await forRender();
  assert.equal(render.status, 200, render.text);
  assert.equal(render.body.approval.takeId, takeB.id);
  assert.equal(render.body.approval.version, 1);
  assert.equal(render.body.timing.takeId, takeB.id);
  assert.equal(render.body.audio.gains.length, takeB.totalSegments);
  const wav = await fetch(origin + render.body.audio.url, { headers: { Cookie: cookies } });
  assert.equal(wav.status, 200);
  const timingB = render.body.timing;
  await page.goto(renderStep);
  await page
    .locator(`[data-render-narration="approved"][data-render-take="${takeB.id}"]`)
    .waitFor();
  checks.push(
    'after fixing the sentence the clean take is approved in the UI (v1, first timeline); the render input names exactly that take with timing, audio and gains; step 7 shows it',
  );

  // 3. A newer take with another voice is not used until it is approved.
  const charon = { presetId: 'documentary_male', voiceId: 'Charon', language: 'en', speed: 1 };
  let created = await call('POST', narration, charon);
  assert.equal(created.status, 201, created.text);
  let takeC = created.body.take;
  while (takeC.status !== 'succeeded') {
    const r = await call('POST', `${narration}/takes/${takeC.id}/run`, {});
    assert.equal(r.status, 200, r.text);
    takeC = r.body.take;
  }
  render = await forRender();
  assert.equal(render.body.approval.takeId, takeB.id, 'the unapproved newer take is ignored');

  // 4. Approving the new voice updates the timeline; scenes that got longer are marked.
  await approveInUi(takeC);
  const state = (await call('GET', approvalUrl)).body;
  assert.equal(state.status, 'current');
  assert.equal(state.approval.version, 2);
  const update = state.approval.timelineUpdate;
  assert.equal(update.previousVersion, 1);
  assert.equal(update.recheckSections.length, timingB.sections.length, 'every scene is slower');
  for (const c of update.changes) assert.ok(c.delta > 0.25, `${c.sectionId} +${c.delta}`);
  await page.locator('[data-timeline-change]').first().waitFor();
  assert.equal(await page.locator('[data-timeline-change]').count(), timingB.sections.length);
  render = await forRender();
  assert.equal(render.body.approval.takeId, takeC.id);
  assert.ok(render.body.timing.durationSeconds > timingB.durationSeconds);
  checks.push(
    `a newer take (Charon) is ignored by the render input until approved; approving it (v2) updates the timeline: ${update.recheckSections.length} scenes longer and marked for review; the render input switches to it`,
  );

  // 5. A script change makes the approval stale: no narration for render.
  const scene = (await latest()).document.sections.at(-1);
  await edit({ op: 'reopen_section', sectionId: scene.id });
  await edit({
    op: 'edit_segment',
    segmentId: scene.segments[0].id,
    text: 'Warm water makes storms stronger and faster.',
  });
  await edit({ op: 'approve_section', sectionId: scene.id });
  await approveScript();
  render = await forRender();
  assert.equal(render.status, 409);
  assert.ok(render.body.error.details.reasons.some((r) => /script changed/.test(r)));
  await page.goto(studio);
  await page.locator('[data-voice-approval="stale"] [data-approval-stale]').waitFor();
  await page.goto(renderStep);
  await page.locator('[data-render-narration="missing"]').waitFor();

  // 6. Revocation: still nothing for render; history keeps every decision.
  const conflict = await call('POST', approvalUrl, {
    takeId: takeC.id,
    decision: 'revoked',
    expectedVersion: 1,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'approval_conflict');
  await page.goto(studio);
  await page.locator('[data-voice-revoke]').click();
  await page.locator('[data-approval-notice]').filter({ hasText: 'revoked' }).waitFor();
  const after = (await call('GET', approvalUrl)).body;
  assert.equal(after.status, 'none');
  assert.deepEqual(
    after.history.map((h) => [h.version, h.decision]),
    [
      [3, 'revoked'],
      [2, 'approved'],
      [1, 'approved'],
    ],
  );
  assert.equal((await forRender()).status, 409);
  checks.push(
    'acceptance: after a script change the approval is stale and the render input is 409 (step 7 "missing"); after revoking (v3) it stays 409; history keeps v1–v3; stale expectedVersion 409',
  );

  // 4. Accessibility and layout.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#voice-approval-title').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, `voice-approval-${width}.png`), fullPage: true });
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
    title: 'Voice approval 129 other ' + Date.now().toString(36),
  });
  const otherApproval = `/api/v1/projects/${other.id}/voice/approval`;
  assert.equal(
    (
      await call('POST', otherApproval, {
        takeId: takeB.id,
        decision: 'approved',
        expectedVersion: 0,
      })
    ).status,
    404,
  );
  assert.equal(
    (await call('POST', approvalUrl, { takeId: takeB.id, decision: 'maybe', expectedVersion: 3 }))
      .status,
    400,
  );
  assert.equal(
    (
      await call('POST', approvalUrl, {
        takeId: takeB.id,
        decision: 'approved',
        expectedVersion: 3,
        x: 1,
      })
    ).status,
    400,
  );
  assert.equal((await call('GET', base + '/voice/approved-narration?x=1')).status, 400);
  assert.equal((await call('POST', base + '/voice/approved-narration', {})).status, 405);
  assert.equal((await call('DELETE', approvalUrl)).status, 405);
  assert.equal((await fetch(origin + base + '/voice/approved-narration')).status, 401);
  checks.push(
    '1280/390 px, axe 0 serious; foreign take 404, bad decision/unknown field/query 400, wrong methods 405, anonymous 401',
  );

  writeFileSync(
    resolve(out, 'results.json'),
    JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n',
  );
  console.log('129 voice approval PASS:\n- ' + checks.join('\n- '));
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
