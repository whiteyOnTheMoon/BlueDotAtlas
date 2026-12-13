// Roadmap 065: public start page against a real production build and PostgreSQL.
// 1) Seeds synthetic videos: only published + rights-cleared + live ones may appear.
// 2) Real Chrome: grid at 1440/390 px, light/dark, no horizontal scroll, no console errors.
// 3) Removes the seed: the empty state appears. 4) Without a database: neutral notice, HTTP 200.
// Needs: built web app, migrated isolated bda_test database. Synthetic data only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { artifacts, createProject, openDatabase, videos } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-public-065-qa');
mkdirSync(out, { recursive: true });
const port = Number(process.env.BDA_065_PORT ?? 3165);
const origin = `http://127.0.0.1:${port}`;
const db = new URL(process.env.DATABASE_URL ?? '');
if (process.env.BDA_DB_TEST !== '1' || !['localhost', '127.0.0.1'].includes(db.hostname) || db.pathname !== '/bda_test') {
  throw new Error('Only the isolated local bda_test database is allowed');
}

function start(env) {
  const child = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: repo, env: { ...process.env, NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  child.log = '';
  child.stdout.on('data', (d) => { child.log = (child.log + String(d)).slice(-4000); });
  child.stderr.on('data', (d) => { child.log = (child.log + String(d)).slice(-4000); });
  return child;
}
async function ready(child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('web failed: ' + child.log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) return; } catch { /* starting */ }
    await delay(500);
  }
  throw new Error('web did not start: ' + child.log);
}
async function stop(child) {
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 20 && child.exitCode === null; i++) await delay(250);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
}

const conn = openDatabase();
const tag = 'qa065' + Date.now().toString(36);
const videoIds = [];
const artifactIds = [];
const checks = [];
async function purge() {
  await conn.pool.query('DELETE FROM videos WHERE id = ANY($1::uuid[])', [videoIds.splice(0)]);
  await conn.pool.query('DELETE FROM artifacts WHERE id = ANY($1::uuid[])', [artifactIds.splice(0)]);
}
let server;
let browser;
try {
  const project = await createProject(conn, { title: 'Synthetic public library ' + tag });
  const day = 24 * 3600 * 1000;
  const seed = async (title, slug, status, publishedAt, rights, durationMs = 540_000) => {
    let finalArtifactId = null;
    if (rights) {
      const [a] = await conn.db.insert(artifacts).values({
        projectVersionId: project.version.id, kind: 'render', rightsStatus: rights, storageKey: `rendered/${tag}/${slug}.mp4`,
      }).returning({ id: artifacts.id });
      artifactIds.push(a.id);
      finalArtifactId = a.id;
    }
    const [v] = await conn.db.insert(videos).values({
      projectId: project.project.id, projectVersionId: project.version.id, title, slug: slug + '-' + tag, status, publishedAt, durationMs, finalArtifactId,
    }).returning({ id: videos.id });
    videoIds.push(v.id);
  };
  const shown = [
    ['Why Hurricanes Are Getting Stronger', 'hurricanes', 1, 604_000],
    ['The Ocean Breathes: Plankton and Oxygen', 'plankton', 4, 492_000],
    ['Ice at the Edge: Greenland in Motion', 'greenland', 9, 561_000],
    ['Rivers in the Sky', 'atmospheric-rivers', 15, 455_000],
  ];
  for (const [title, slug, ago, ms] of shown) await seed(title, slug, 'published', new Date(Date.now() - ago * day), 'cleared', ms);
  await seed('HIDDEN draft', 'hidden-draft', 'draft', null, null);
  await seed('HIDDEN unreviewed rights', 'hidden-rights', 'published', new Date(Date.now() - day), 'unreviewed');
  await seed('HIDDEN scheduled', 'hidden-future', 'published', new Date(Date.now() + day), 'cleared');

  server = start({});
  await ready(server);
  const html = await (await fetch(origin + '/')).text();
  for (const [title] of shown) assert.ok(html.includes(title), 'listed: ' + title);
  assert.doesNotMatch(html, /HIDDEN/, 'unpublished, uncleared or scheduled videos never appear');
  assert.doesNotMatch(html, /rendered\/|storage_key|unreviewed|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'no internal ids, keys or rights notes');
  assert.ok(html.indexOf(shown[0][0]) < html.indexOf(shown[3][0]), 'newest first');
  checks.push('grid lists exactly the 4 published, cleared, live films, newest first, no internal data');

  browser = await chromium.launch({ headless: true, ...(process.env.BDA_CHROME_PATH ? { executablePath: process.env.BDA_CHROME_PATH } : { channel: 'chrome' }) });
  const shoot = async (name) => {
    for (const [width, height] of [[1440, 1000], [390, 844]]) {
      for (const scheme of ['light', 'dark']) {
        const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce', deviceScaleFactor: 2 });
        const errors = [];
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + ' ' + (m.location()?.url ?? '')); });
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto(origin + '/', { waitUntil: 'load' });
        await page.getByRole('heading', { name: 'The Planet Has a Story.', exact: true }).waitFor();
        const layout = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
        assert.ok(layout.scroll <= layout.client, `no horizontal scroll ${name} ${width}/${scheme}: ${layout.scroll}>${layout.client}`);
        assert.deepEqual(errors, [], `browser errors ${name} ${width}/${scheme}`);
        await page.screenshot({ path: resolve(out, `065-${name}-${width}-${scheme}.png`), fullPage: true });
        await page.close();
      }
    }
  };
  await shoot('grid');
  const page = await browser.newPage();
  await page.goto(origin + '/');
  assert.equal(await page.getByRole('list', { name: 'Published films' }).getByRole('link').count(), 4);
  assert.equal(await page.getByRole('link', { name: /Why Hurricanes Are Getting Stronger/ }).getAttribute('href'), '/videos/hurricanes-' + tag);
  assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').count(), 1, 'public nav stays minimal');
  await page.close();
  checks.push('Chrome: 1440/390 px, light/dark, no horizontal scroll, no console errors, cards link to /videos/<slug>');

  await purge();
  const empty = await (await fetch(origin + '/')).text();
  assert.match(empty, /The first films are in production\./);
  assert.doesNotMatch(empty, /Published films/);
  await shoot('empty');
  checks.push('empty state when nothing is published');
  await stop(server);

  server = start({ DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' });
  await ready(server);
  const down = await fetch(origin + '/');
  assert.equal(down.status, 200);
  assert.match(await down.text(), /The library is briefly unavailable\./);
  checks.push('database down: HTTP 200 with a neutral notice, no error page');
  console.log('065 PUBLIC START PAGE PASS\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  if (server) await stop(server);
  await purge();
  await conn.pool.end();
}
