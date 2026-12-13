// Roadmap 093: research brief, end to end against the production build.
// Synthetic reports about one storm form a topic; synthetic claims are added through the API
// (five primary-backed facts, one with differing figures, one spectacular news-only claim,
// one unverified). Then:
// 1. GET /api/v1/topic-clusters/<id>/brief returns research-brief.v1 JSON a machine can use:
//    5–10 facts with sources, chronology, open questions, visual ideas, dramaturgy, ready.
// 2. The spectacular claim is listed as "not used (blocked)" and never as a fact.
// 3. ?format=markdown is readable text; /admin/topics/<id>/brief shows the same brief with
//    headings for people, without serious axe (WCAG 2.1 AA) violations.
// 4. Admin only, query validation, 404, read-only methods.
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
  deleteSource,
  openDatabase,
  rebuildTopicClusters,
} from '../packages/db/dist/index.js';

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-research-brief-093-qa');
mkdirSync(out, { recursive: true });
const port = 3193;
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
  throw new Error('093 runs only against the disposable bda_test database with synthetic credentials');
}

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...process.env, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });
server.stderr.on('data', (d) => { log = (log + String(d)).slice(-4000); });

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
  const earlier = await conn.pool.query("SELECT id FROM news_sources WHERE name LIKE 'QA 093 %' AND deleted_at IS NULL");
  for (const row of earlier.rows) await deleteSource(conn, row.id);
  async function ingest(name, items) {
    const source = await createSource(conn, {
      name: 'QA 093 ' + name + ' ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/qa-093/' + tag + '/' + name + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic QA source for the 093 research brief check.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    await completeSourceFetch(conn, claim, {
      worker: 'qa-093', startedAt: new Date(), durationMs: 4, outcome: 'ok', feedFormat: 'rss2',
      entries: items.map(([link, title, summary, h]) => ({
        dedupeKey: key(tag + link),
        url: link + tag,
        title: title + ' [' + tag + ']',
        summary, author: null, publishedAt: hoursAgo(h), credit: null,
      })),
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
  }
  // Synthetic texts written for this check.
  await ingest('agency', [['https://agency.example.org/nyx-', 'Hurricane Nyx strengthens near Jamaica', 'Hurricane hunters measured a central pressure of 935 hPa.', 50]]);
  await ingest('science', [['https://science.example.org/nyx-', 'Satellites track Hurricane Nyx over Jamaica', 'Satellite data show warm water fuelling the storm.', 30]]);
  await ingest('local', [['https://kingston.example.org/nyx-', 'Hurricane Nyx: Jamaica opens shelters', 'Residents in Kingston prepared shelters.', 12]]);
  await rebuildTopicClusters(conn);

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
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* markdown */ }
    return { status: res.status, body: json, text, type: res.headers.get('content-type') };
  };

  const clusters = (await call('GET', '/api/v1/topic-clusters?limit=200')).body.clusters;
  const topic = clusters.find((c) => c.members.some((m) => m.title.endsWith('[' + tag + ']')));
  assert.ok(topic, 'storm topic built');
  assert.equal(topic.itemCount, 3);
  const topicKey = topic.key;
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  async function fact(statement, extra, evidence) {
    const created = await call('POST', '/api/v1/claims', { topicKey, statement: 'Synthetic: ' + statement, observedAt: daysAgo(2), ...extra });
    assert.equal(created.status, 201, created.text);
    for (const e of evidence) {
      const added = await call('POST', '/api/v1/claims/' + created.body.id + '/evidence', { url: 'https://data.example.org/' + randomUUID(), locator: 'Advisory 14, table', publishedAt: daysAgo(1.5), ...e });
      assert.equal(added.status, 201, added.text);
    }
    return created.body;
  }
  const primary = { kind: 'primary', publisher: 'Example Hurricane Center' };
  const supported = async (claim, patch = {}) => {
    const r = await call('PATCH', '/api/v1/claims/' + claim.id, { status: 'supported', confidence: 'high', ...patch });
    assert.equal(r.status, 200, r.text);
    return r.body;
  };
  await supported(await fact('central pressure fell to 935 hPa.', { kind: 'measurement', value: 935, unit: 'hPa' }, [primary]));
  await supported(await fact('maximum sustained winds reached 230 km/h.', { kind: 'measurement', value: 230, unit: 'km/h' }, [{ ...primary, reportedValue: 230 }, { kind: 'secondary', publisher: 'Model Group', reportedValue: 205, stance: 'qualifies' }]));
  await supported(await fact('rainfall reached 380 mm in the Blue Mountains.', { kind: 'measurement', value: 380, unit: 'mm' }, [{ ...primary, publisher: 'Example Met Service' }]));
  await supported(await fact('storm surge reached 2.5 m in Kingston harbour.', { kind: 'measurement', value: 2.5, unit: 'm' }, [primary]));
  await supported(await fact('the storm passed over unusually warm water.', { kind: 'context' }, [{ ...primary, publisher: 'Example Ocean Agency' }]));
  await supported(await fact('the eye crossed the south coast near Kingston.', { kind: 'event' }, [primary]));
  const wild = await fact('Nyx is the strongest storm ever, an unprecedented catastrophe.', { kind: 'event' }, [{ kind: 'secondary', publisher: 'Tabloid Daily' }]);
  await fact('about a third of the island lost power.', { kind: 'event' }, [{ kind: 'secondary', publisher: 'Kingston News' }]);

  // 1. Machine-readable brief.
  const api = '/api/v1/topic-clusters/' + topic.id + '/brief';
  assert.equal((await fetch(origin + api)).status, 401);
  const json = await call('GET', api);
  assert.equal(json.status, 200, json.text);
  const b = json.body;
  assert.equal(b.schema, 'research-brief.v1');
  assert.equal(b.topic.key, topicKey);
  assert.ok(b.facts.length >= 5 && b.facts.length <= 10, String(b.facts.length));
  assert.ok(b.facts.every((f) => f.sources.length > 0 && f.when && (f.verdict === 'confirmed' || f.verdict === 'qualified')));
  assert.deepEqual(b.facts.slice(0, 3).map((f) => f.figure), ['935 hPa', '380 mm', '2.5 m']);
  const winds = b.facts.find((f) => f.figure === '230 km/h');
  assert.equal(winds.verdict, 'qualified');
  assert.ok(b.chronology.length >= 4 && b.chronology.some((e) => e.kind === 'observation'));
  assert.ok(b.sources[0].kind === 'primary' && b.sources.some((s) => s.kind === 'report'));
  assert.ok(b.visualIdeas.some((v) => v.type === 'map') && b.visualIdeas.some((v) => v.type === 'chart'));
  assert.deepEqual(b.dramaturgy.map((d) => d.beat), ['hook', 'context', 'evidence', 'uncertainty', 'outlook']);
  assert.ok(b.uncertainties.some((u) => u.text.startsWith('Unclear: "Synthetic: about a third')));
  assert.deepEqual(b.readiness, { ready: true, issues: [] });
  checks.push(`research-brief.v1 JSON: ${b.facts.length} facts (5 confirmed first, 230 km/h qualified with differing figure), ${b.chronology.length} chronology steps, ${b.sources.length} sources (primary first), ${b.uncertainties.length} open points, ${b.visualIdeas.length} visual ideas, 5 dramaturgy beats, ready`);

  // 2. Spectacular claim not used.
  assert.ok(!b.facts.some((f) => f.claimId === wild.id));
  assert.deepEqual(b.notUsed.map((n) => n.claimId), [wild.id]);
  assert.ok(!b.sources.some((s) => s.publisher === 'Tabloid Daily'));
  assert.ok(!b.dataStand.some((l) => l.startsWith('Tabloid Daily')), 'blocked source not in data stand');
  checks.push('spectacular news-only claim listed under "not used (blocked)", never a fact, its source neither cited nor in the data stand');

  // 3. Markdown and the view.
  const md = await call('GET', api + '?format=markdown');
  assert.equal(md.status, 200);
  assert.match(md.type, /^text\/markdown/);
  for (const h of ['# Research brief: ', '## Situation', '## Chronology', '## Key facts (', '## Open questions', '## Not used (blocked)', '## Sources', '## Visual ideas', '## Possible dramaturgy']) assert.ok(md.text.includes(h), h);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(browserOrigin + '/admin/topics/' + topic.id + '/brief');
  await page.getByRole('heading', { level: 1, name: b.topic.title }).waitFor();
  for (const name of ['Situation', 'Chronology', 'Open questions', 'Not used (blocked)', 'Sources', 'Visual ideas', 'Possible dramaturgy']) {
    await page.getByRole('heading', { level: 2, name, exact: true }).waitFor();
  }
  assert.equal(await page.locator('[data-brief-facts] > li').count(), b.facts.length);
  assert.equal(await page.locator('[data-brief-ready="true"]').count(), 1);
  assert.equal(await page.locator('[data-brief-facts]').getByText('strongest storm ever').count(), 0);
  await page.screenshot({ path: resolve(out, 'brief-1024.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | '));
  });
  assert.deepEqual(violations, []);
  await page.goto(browserOrigin + '/admin/topics/' + randomUUID() + '/brief');
  await page.getByRole('heading', { name: 'Topic not found' }).waitFor();
  checks.push('Markdown (text/markdown) with all sections; /admin/topics/<id>/brief shows headings, ' + b.facts.length + ' facts, readiness, no blocked claim among facts, 0 serious axe violations; unknown topic shows "Topic not found"');

  // 4. Guards.
  for (const q of ['?format=pdf', '?format=json&format=markdown', '?x=1']) assert.equal((await call('GET', api + q)).status, 400, q);
  assert.equal((await call('GET', '/api/v1/topic-clusters/' + randomUUID() + '/brief')).status, 404);
  assert.equal((await call('GET', '/api/v1/topic-clusters/nope/brief')).status, 400);
  assert.equal((await call('POST', api, {})).status, 405);
  assert.equal((await call('DELETE', api, undefined, { origin })).status, 405);
  checks.push('anonymous 401, bad format/query 400, invalid id 400, unknown topic 404, POST/DELETE 405');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  writeFileSync(resolve(out, 'research-brief.v1.json'), JSON.stringify(b, null, 2) + '\n');
  writeFileSync(resolve(out, 'research-brief.md'), md.text);
  console.log('093 research brief PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
