// Roadmap 133: topic step integration, end to end against the production build in Chrome.
// 1. Five claims of one topic with different review verdicts (confirmed, qualified, unclear,
//    blocked). Selecting the topic in step 3 freezes the snapshot; the handoff panel lists
//    exactly the confirmed and qualified facts as handed to the script, and every other claim
//    with its reason. The project brief (131) and the frozen source register (132) are shown.
// 2. The outline drafted from the snapshot cites only handed-over claims; binding "current".
// 3. New research accepted as snapshot v2: the outline is marked as built on an older snapshot.
// 4. Guards (401, 400, 404, 405) and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  openDatabase,
  rebuildTopicClusters,
  createProject,
} from '../packages/db/dist/index.js';

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-research-handoff-133-qa');
mkdirSync(out, { recursive: true });
const port = 3233;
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
  throw new Error('133 runs only against the disposable bda_test database with synthetic credentials');
}

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...process.env, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });

const conn = openDatabase();
const checks = [];
const key = (s) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const tag = Date.now().toString(36);
  await conn.pool.query('UPDATE news_sources SET active = false');
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 133 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-133/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 133 handoff check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-133', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([link, title, summary, h]) => ({
        dedupeKey: key(tag + link),
        url: link + tag,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h), credit: null,
      })),
    });
    return source;
  }
  // Synthetic texts written for this check. Both sources stay active: they form the register.
  await ingest('agency', [['https://agency.example.org/kestrel-', 'Typhoon Kestrel strengthens east of Luzon', 'Hurricane hunters measured a central pressure of 940 hPa.', 40]]);
  await ingest('science', [['https://science.example.org/kestrel-', 'Satellites track Typhoon Kestrel near Luzon', 'Satellite data show warm water fuelling the typhoon.', 30]]);
  await rebuildTopicClusters(conn);
  const { project } = await createProject(conn, { title: 'QA 133 Handoff ' + tag, brief: { language: 'de', targetMinutes: 8, note: null } });

  browser = await chromium.launch({ headless: true, ...(process.env.CI ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const topics = (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters;
  const storm = topics.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(storm, 'typhoon topic built');
  const topicKey = storm.key;
  const newClaim = async (body) => {
    const r = await call('POST', '/api/v1/claims', { topicKey, ...body });
    assert.equal(r.status, 201, r.text);
    return r.body.id;
  };
  const ev = (id, over) => call('POST', '/api/v1/claims/' + id + '/evidence', { kind: 'secondary', url: 'https://news.example.org/' + randomUUID(), publisher: 'Daily News', locator: 'paragraph 2', ...over });

  // Confirmed: primary source, supported.
  const pressure = await newClaim({ statement: 'Synthetic: central pressure fell to 940 hPa.', kind: 'measurement', value: 940, unit: 'hPa', observedAt: hoursAgo(41) });
  await ev(pressure, { kind: 'primary', publisher: 'Example Typhoon Center', locator: 'Advisory 7, table' });
  assert.equal((await call('PATCH', '/api/v1/claims/' + pressure, { status: 'supported', confidence: 'high' })).body.review.verdict, 'confirmed');
  const wind = await newClaim({ statement: 'Synthetic: sustained winds reached 205 km/h.', kind: 'measurement', value: 205, unit: 'km/h', observedAt: hoursAgo(40) });
  await ev(wind, { kind: 'primary', publisher: 'Example Typhoon Center', locator: 'Advisory 7, winds' });
  assert.equal((await call('PATCH', '/api/v1/claims/' + wind, { status: 'supported', confidence: 'high' })).body.review.verdict, 'confirmed');
  // Qualified: a qualifying source and marked disputed.
  const sst = await newClaim({ statement: 'Synthetic: sea surface temperature reached 30.4 °C.', kind: 'measurement', value: 30.4, unit: '°C', observedAt: hoursAgo(45) });
  await ev(sst, { kind: 'primary', publisher: 'Ocean Agency', reportedValue: 30.4 });
  await ev(sst, { publisher: 'Model Group', reportedValue: 29.6, stance: 'qualifies' });
  const q = await call('PATCH', '/api/v1/claims/' + sst, { status: 'disputed', uncertaintyNote: 'Agencies use different baselines.' });
  assert.equal(q.body.review.verdict, 'qualified', q.text);
  // Unclear: no evidence.
  const unclear = await newClaim({ statement: 'Synthetic: about 40 villages were evacuated.', kind: 'context' });
  // Blocked: spectacular statement on news reports only.
  const wild = await newClaim({ statement: 'Synthetic: an unprecedented, record storm surge hit the coast.', kind: 'event' });
  await ev(wild, {});
  const blocked = await ev(wild, { publisher: 'Other Paper' });
  assert.equal(blocked.body.review.verdict, 'blocked');

  // 0. Before a topic is selected there is nothing to hand over.
  const empty = await call('GET', '/api/v1/projects/' + project.id + '/research-handoff');
  assert.equal(empty.status, 200, empty.text);
  assert.equal(empty.body.selected, false);
  assert.equal(empty.body.projectBrief.language, 'de');

  // 1. Select in step 3: the handoff lists exactly the reviewed facts.
  await page.goto(browserOrigin + '/admin/projects/' + project.id + '/studio/discover-topics');
  await page.locator('.research-handoff [data-handoff-empty]').waitFor();
  const card = page.locator(`[data-topic-key="${topicKey}"]`);
  for (let i = 0; i < 10 && (await card.count()) === 0; i++) {
    await page.getByRole('heading', { name: 'Topic suggestions', level: 3 }).waitFor();
    if ((await card.count()) === 0) await page.getByRole('button', { name: /^Show more topics/ }).click();
  }
  await card.getByRole('button', { name: /^Select Topic/ }).click();
  const panel = page.locator('.research-handoff[data-handoff-snapshot="1"]');
  await panel.waitFor();
  assert.equal(await panel.getAttribute('data-handoff-facts'), '3');
  assert.equal(await panel.getAttribute('data-handoff-ok'), 'true');
  const handed = await panel.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')).sort());
  assert.deepEqual(handed, [pressure, sst, wind].sort());
  assert.equal(await panel.locator(`[data-fact="${sst}"]`).getAttribute('data-verdict'), 'qualified');
  assert.equal(await panel.locator(`[data-excluded="${wild}"]`).getAttribute('data-reason'), 'blocked');
  assert.equal(await panel.locator(`[data-excluded="${unclear}"]`).getAttribute('data-reason'), 'unclear');
  await panel.getByText('Blocked in review: never used.').waitFor();
  assert.equal(await panel.locator('[data-handoff-language]').getAttribute('data-handoff-language'), 'de');
  await panel.getByText(/about 8 min/).waitFor();
  await panel.getByText(/sources? frozen with the snapshot/).waitFor();
  assert.equal(await panel.locator('[data-binding="outline"]').getAttribute('data-binding-state'), 'none');
  const h1 = (await call('GET', '/api/v1/projects/' + project.id + '/research-handoff')).body;
  assert.equal(h1.snapshot.version, 1);
  assert.ok(h1.register.sources >= 2, 'register frozen with the snapshot');
  const snap1 = (await call('GET', '/api/v1/projects/' + project.id + '/topic/snapshots/1')).body;
  assert.deepEqual(h1.handoff.facts.map((f) => f.claimId), snap1.content.brief.facts.map((f) => f.claimId));
  checks.push(`"Select Topic" froze snapshot v1; handoff: ${h1.handoff.facts.length} facts (confirmed + qualified), ${h1.handoff.excluded.length} excluded (${h1.handoff.excluded.map((e) => e.reason).sort().join(', ')}); project brief de · 8 min; register with ${h1.register.sources} sources`);

  await panel.screenshot({ path: resolve(out, 'handoff-1280.png') });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  checks.push('0 serious axe violations (WCAG 2.1 AA) in step 3 with the handoff panel');

  // 2. The outline built from the snapshot cites only handed-over claims.
  const drafted = await call('POST', '/api/v1/projects/' + project.id + '/outline/draft', { parentVersion: null });
  assert.equal(drafted.status, 201, drafted.text);
  const allowed = new Set([...h1.handoff.facts.map((f) => f.claimId), ...h1.handoff.openQuestions.flatMap((o) => (o.claimId ? [o.claimId] : []))]);
  const cited = drafted.body.outline.outline.chapters.flatMap((c) => c.claimIds);
  assert.ok(cited.length > 0);
  for (const c of cited) assert.ok(allowed.has(c), 'outline cites ' + c);
  assert.equal(cited.includes(wild), false);
  await page.reload();
  await page.locator('.research-handoff [data-binding="outline"][data-binding-state="current"]').waitFor();
  checks.push(`outline v1 drafted from snapshot v1 cites only handed-over claims (${new Set(cited).size} distinct, blocked claim absent); binding "current"`);

  // 3. New research accepted as v2: the outline is on an older snapshot now.
  assert.equal((await call('PATCH', '/api/v1/claims/' + pressure, { value: 935 })).status, 200);
  const accepted = await call('POST', '/api/v1/projects/' + project.id + '/topic/snapshots', {});
  assert.equal(accepted.status, 201, accepted.text);
  await page.reload();
  await page.locator('.research-handoff[data-handoff-snapshot="2"] [data-binding="outline"][data-binding-state="older_snapshot"]').waitFor();
  const h2 = (await call('GET', '/api/v1/projects/' + project.id + '/research-handoff')).body;
  assert.notEqual(h2.handoffHash, h1.handoffHash);
  checks.push('new research accepted as snapshot v2: handoff hash changes, outline marked as built on an older snapshot');

  // 4. Guards.
  const path = '/api/v1/projects/' + project.id + '/research-handoff';
  assert.equal((await fetch(origin + path)).status, 401);
  assert.equal((await call('GET', path + '?x=1')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/not-a-uuid/research-handoff')).status, 400);
  assert.equal((await call('GET', '/api/v1/projects/' + randomUUID() + '/research-handoff')).status, 404);
  assert.equal((await call('POST', path, {})).status, 405);
  checks.push('anonymous 401, query/id 400, unknown project 404, POST 405 (read only)');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('133 research handoff PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
