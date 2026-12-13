// Roadmap 066: public video detail page + media routes against a production build, PostgreSQL,
// an isolated private storage root and real Chrome (desktop + phone emulation).
// Synthetic media only (FFmpeg test pattern + tone). Needs: built web app, migrated bda_test,
// BDA_STORAGE_TEST=1, ffmpeg. Removes its rows and files at the end.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, devices } from 'playwright';
import { createProject, markVideoReady, openDatabase, publishVideo, updateVideoMetadata, withdrawVideo } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-video-066-qa');
mkdirSync(out, { recursive: true });
const port = Number(process.env.BDA_066_PORT ?? 3166);
const origin = `http://127.0.0.1:${port}`;
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (process.env.BDA_DB_TEST !== '1' || process.env.BDA_STORAGE_TEST !== '1' || !['localhost', '127.0.0.1'].includes(dbUrl.hostname) || dbUrl.pathname !== '/bda_test') {
  throw new Error('Only the isolated local bda_test database and storage test mode are allowed');
}

// Isolated private storage root (same rules as LocalStorage.openIsolatedTestRoot).
const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-066-'));
chmodSync(root, 0o700);
const tag = 'qa066' + Date.now().toString(36);
function store(key, bytes) {
  const parts = key.split('/');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  writeFileSync(join(dir, parts.at(-1)), bytes, { mode: 0o600 });
  return createHash('sha256').update(bytes).digest('hex');
}
const scratch = mkdtempSync(join(tmpdir(), 'bda-066-media-'));
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'main', '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', join(scratch, 'film.mp4')]);
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=1:duration=1', '-frames:v', '1', join(scratch, 'poster.png')]);
const mp4 = readFileSync(join(scratch, 'film.mp4'));
const png = readFileSync(join(scratch, 'poster.png'));
const vtt = Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:03.500\nSynthetic test caption.\n');
rmSync(scratch, { recursive: true, force: true });
const keys = {
  media: `rendered/test-066/${tag}.mp4`,
  poster: `uploads/test-066/${tag}-poster.png`,
  subtitles: `uploads/test-066/${tag}-captions.vtt`,
};
const sha = { media: store(keys.media, mp4), poster: store(keys.poster, png), subtitles: store(keys.subtitles, vtt) };

const conn = openDatabase();
const videoIds = [];
const artifactIds = [];
async function purge() {
  await conn.pool.query('DELETE FROM videos WHERE id = ANY($1::uuid[])', [videoIds.splice(0)]);
  await conn.pool.query('DELETE FROM artifacts WHERE id = ANY($1::uuid[])', [artifactIds.splice(0)]);
}
async function artifact(versionId, kind, key, checksum, rights = 'cleared') {
  const r = await conn.pool.query(
    `INSERT INTO artifacts (project_version_id, kind, rights_status, storage_key, checksum_sha256)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`, [versionId, kind, rights, key, checksum]);
  artifactIds.push(r.rows[0].id);
  return r.rows[0].id;
}
async function video(project, slug, title, finalArtifactId, status = 'published', publishedAt = new Date(Date.now() - 3600_000)) {
  const r = await conn.pool.query(
    `INSERT INTO videos (project_id, project_version_id, title, slug, status, published_at, duration_ms, final_artifact_id)
     VALUES ($1, $2, $3, $4, $5, $6, 4000, $7) RETURNING id`,
    [project.project.id, project.version.id, title, slug, status, publishedAt, finalArtifactId]);
  videoIds.push(r.rows[0].id);
  return r.rows[0].id;
}

function start() {
  const child = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: repo, env: { ...process.env, NODE_ENV: 'production', BDA_046_TEST_STORAGE_ROOT: root }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  child.log = '';
  child.stdout.on('data', (d) => { child.log = (child.log + String(d)).slice(-4000); });
  child.stderr.on('data', (d) => { child.log = (child.log + String(d)).slice(-4000); });
  return child;
}
async function stop(child) {
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 20 && child.exitCode === null; i++) await delay(250);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
}

const checks = [];
let server;
let browser;
try {
  // Main film: own version with poster + subtitles. Plain film: separate project, no companions.
  const main = await createProject(conn, { title: 'Synthetic 066 ' + tag });
  const plain = await createProject(conn, { title: 'Synthetic 066 plain ' + tag });
  const hidden = await createProject(conn, { title: 'Synthetic 066 hidden ' + tag });
  const mediaId = await artifact(main.version.id, 'render', keys.media, sha.media);
  await artifact(main.version.id, 'thumbnail', keys.poster, sha.poster);
  await artifact(main.version.id, 'subtitle', keys.subtitles, sha.subtitles);
  const slug = 'synthetic-pattern-' + tag;
  // 067: created as a draft without slug, then edited, marked ready and published via the service.
  const mainVideo = await video(main, null, 'Draft title', mediaId, 'draft', null);
  const plainSlug = 'plain-' + tag;
  await video(plain, plainSlug, 'Synthetic Plain Film', await artifact(plain.version.id, 'render', keys.media.replace('.mp4', '-p.mp4'), sha.media));
  store(keys.media.replace('.mp4', '-p.mp4'), mp4);
  const hiddenMedia = await artifact(hidden.version.id, 'render', keys.media.replace('.mp4', '-h.mp4'), sha.media);
  store(keys.media.replace('.mp4', '-h.mp4'), mp4);
  await video(hidden, 'in-review-' + tag, 'HIDDEN in review', hiddenMedia, 'in_review', null);
  await video(hidden, 'scheduled-' + tag, 'HIDDEN scheduled', hiddenMedia, 'published', new Date(Date.now() + 86400_000));
  await video(hidden, 'uncleared-' + tag, 'HIDDEN uncleared', await artifact(hidden.version.id, 'render', keys.media.replace('.mp4', '-u.mp4'), sha.media, 'unreviewed'));

  server = start();
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + server.log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  const base = origin + '/videos/' + slug;

  // 067: before publishing, neither the grid nor the URL shows the film.
  await updateVideoMetadata(conn, mainVideo, { title: 'Synthetic Test Pattern', slug, description: 'A synthetic test pattern with a tone.\nUsed only for automated checks.', language: 'de' });
  await markVideoReady(conn, mainVideo);
  assert.equal((await fetch(base)).status, 404, 'ready, not published: no public URL');
  assert.equal((await fetch(base + '/media')).status, 404);
  assert.doesNotMatch(await (await fetch(origin + '/')).text(), /Synthetic Test Pattern/, 'not in the grid');
  await publishVideo(conn, mainVideo);
  checks.push('067: draft → metadata → ready stays invisible (grid and URL 404); publishVideo makes it public');

  // Page HTML: title, poster route, subtitles track; no storage keys or internal ids.
  const page = await fetch(base);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Synthetic Test Pattern/);
  assert.match(html, new RegExp(`poster="/videos/${slug}/poster"`));
  assert.match(html, new RegExp(`<source src="/videos/${slug}/media" type="video/mp4"`));
  assert.match(html, new RegExp(`<track kind="subtitles" src="/videos/${slug}/subtitles" srcLang="de" label="German"`, 'i'));
  assert.match(html, /A synthetic test pattern with a tone\./);
  assert.match(html, /<meta name="description" content="A synthetic test pattern with a tone\./);
  assert.doesNotMatch(html, /rendered\/|uploads\/|storage_key|bda-storage|[0-9a-f]{64}/);
  assert.ok(!html.includes(mainVideo), 'no internal video id');
  checks.push('page: title, description (meta + text), poster, MP4 source, WebVTT track in the video language (de/German); no storage keys, hashes or ids');

  // Media route: full, Range, suffix, unsatisfiable, HEAD, methods, query.
  const full = await fetch(base + '/media');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('cache-control'), 'public, no-cache');
  assert.equal(full.headers.get('etag'), `"${sha.media}"`);
  assert.equal(createHash('sha256').update(Buffer.from(await full.arrayBuffer())).digest('hex'), sha.media);
  const part = await fetch(base + '/media', { headers: { Range: 'bytes=10-109' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 10-109/${mp4.length}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), mp4.subarray(10, 110));
  assert.equal((await fetch(base + '/media', { headers: { Range: 'bytes=999999999-' } })).status, 416);
  const head = await fetch(base + '/media', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.ok([null, String(mp4.length)].includes(head.headers.get('content-length')), 'HEAD length');
  assert.equal((await head.arrayBuffer()).byteLength, 0, 'HEAD has no body');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal((await fetch(base + '/media', { method })).status, 405, method);
  assert.equal((await fetch(base + '/media?path=/etc/passwd')).status, 400);
  const poster = await fetch(base + '/poster');
  assert.equal(poster.status, 200);
  assert.equal(poster.headers.get('content-type'), 'image/png');
  assert.equal(createHash('sha256').update(Buffer.from(await poster.arrayBuffer())).digest('hex'), sha.poster);
  const subs = await fetch(base + '/subtitles');
  assert.equal(subs.status, 200);
  assert.equal(subs.headers.get('content-type'), 'text/vtt; charset=utf-8');
  assert.match(await subs.text(), /^WEBVTT/);
  checks.push('media: 200/206/416/HEAD, SHA-identical, ETag, public no-cache; poster PNG, subtitles text/vtt; 405 for writes, 400 for query');

  // Plain film: fallback poster, no track, companion routes 404.
  const plainHtml = await (await fetch(origin + '/videos/' + plainSlug)).text();
  assert.match(plainHtml, /poster="\/brand\/poster-fallback\.svg"/);
  assert.doesNotMatch(plainHtml, /<track/);
  assert.equal((await fetch(origin + '/videos/' + plainSlug + '/poster')).status, 404);
  assert.equal((await fetch(origin + '/videos/' + plainSlug + '/subtitles')).status, 404);
  assert.equal((await fetch(origin + '/brand/poster-fallback.svg')).status, 200);
  checks.push('no poster/subtitles: brand fallback poster, no track, companion routes 404');

  // Hidden, unknown and malformed slugs: page and media are plain 404s.
  for (const s of ['in-review-' + tag, 'scheduled-' + tag, 'uncleared-' + tag, 'unknown-' + tag, 'UPPER', 'a--b', '..%2Fetc']) {
    assert.equal((await fetch(origin + '/videos/' + s)).status, 404, 'page ' + s);
    assert.equal((await fetch(origin + '/videos/' + s + '/media')).status, 404, 'media ' + s);
  }
  const home = await (await fetch(origin + '/')).text();
  assert.doesNotMatch(home, /HIDDEN/);
  assert.match(home, new RegExp(`/videos/${slug}/poster`), 'grid card shows the poster');
  checks.push('in review, scheduled, rights not cleared, unknown, malformed: 404 for page and media; grid shows poster');

  // Real Chrome: desktop and phone, the MP4 plays, subtitles load, no console errors.
  browser = await chromium.launch({ headless: true, ...(process.env.BDA_CHROME_PATH ? { executablePath: process.env.BDA_CHROME_PATH } : { channel: 'chrome' }) });
  for (const [name, options] of [
    ['desktop-1440', { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 }],
    ['phone-iphone13', { ...devices['iPhone 13'] }],
  ]) {
    for (const scheme of ['light', 'dark']) {
      const context = await browser.newContext({ ...options, colorScheme: scheme, reducedMotion: 'reduce' });
      const tab = await context.newPage();
      const errors = [];
      tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + ' ' + (m.location()?.url ?? '')); });
      tab.on('pageerror', (e) => errors.push(String(e)));
      await tab.goto(base, { waitUntil: 'load' });
      await tab.getByRole('heading', { name: 'Synthetic Test Pattern' }).waitFor();
      const played = await tab.locator('video').evaluate((v) => new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(new Error('playback timeout, readyState ' + v.readyState + ', error ' + (v.error?.code ?? '-'))), 20000);
        v.muted = true;
        v.addEventListener('error', () => fail(new Error('media error ' + v.error?.code)), { once: true });
        v.addEventListener('timeupdate', function check() {
          if (v.currentTime > 0.5) { clearTimeout(timer); v.removeEventListener('timeupdate', check); v.pause(); ok({ duration: v.duration, time: v.currentTime, width: v.videoWidth }); }
        });
        v.play().catch(fail);
      }));
      assert.ok(Math.abs(played.duration - 4) < 0.2, 'duration ' + played.duration);
      assert.equal(played.width, 1280);
      const cues = await tab.locator('video').evaluate((v) => new Promise((ok) => {
        const track = v.textTracks[0];
        track.mode = 'showing';
        const el = v.querySelector('track');
        const done = () => ok(track.cues ? track.cues.length : 0);
        if (el.readyState === 2) done(); else el.addEventListener('load', done, { once: true });
        setTimeout(done, 5000);
      }));
      assert.equal(cues, 1, 'one WebVTT cue');
      await tab.locator('video').evaluate((v) => { v.currentTime = 1; });
      await delay(400);
      const layout = await tab.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      assert.ok(layout.scroll <= layout.client, `no horizontal scroll ${name}/${scheme}`);
      assert.deepEqual(errors, [], `browser errors ${name}/${scheme}`);
      await tab.screenshot({ path: resolve(out, `066-${name}-${scheme}.png`), fullPage: true });
      await context.close();
    }
  }
  const grid = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  await grid.goto(origin + '/', { waitUntil: 'load' });
  await grid.locator(`img[src="/videos/${slug}/poster"]`).evaluate((img) => img.decode());
  await grid.screenshot({ path: resolve(out, '066-grid-with-poster-1440.png'), fullPage: true });
  await grid.close();
  checks.push('Chrome desktop 1440 + iPhone 13, light/dark: MP4 plays (4 s, 1280 px), seek, 1 WebVTT cue, no horizontal scroll, no console errors');

  // Withdrawal takes effect immediately (no cache): unpublish → page and media 404.
  await withdrawVideo(conn, mainVideo);
  assert.equal((await fetch(base)).status, 404);
  assert.equal((await fetch(base + '/media')).status, 404);
  assert.equal((await fetch(base + '/poster')).status, 404);
  checks.push('067 withdrawVideo: page, media and poster are 404 at once, gone from the grid');
  assert.doesNotMatch(await (await fetch(origin + '/')).text(), /Synthetic Test Pattern/);
  console.log('066 VIDEO DETAIL PASS\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  if (server) await stop(server);
  await purge();
  await conn.pool.end();
  rmSync(root, { recursive: true, force: true });
}
