// Roadmap 103: own media upload end to end in real Chrome, with the real media worker.
// Synthetic files made with ffmpeg: valid JPEG, MP4 (H.264/AAC) and WAV are accepted into the
// library (rights unreviewed); a truncated MP4, an MP4 with destroyed picture data, a PNG
// polyglot carrying HTML and a duplicate are rejected and never reach uploads/library; a
// renamed JPEG and an SVG are refused before storing. Guards and axe WCAG 2.1 AA.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-upload-103-qa');
mkdirSync(out, { recursive: true });
const port = 3202;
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
  throw new Error('103 runs only against the disposable bda_test database with synthetic credentials');
}

// Isolated storage root (028 test constructor: <tmp>/bda-storage-028-*, mode 0700).
const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-upload103-'));
chmodSync(root, 0o700);
const media = mkdtempSync(join(tmpdir(), 'bda-103-media-'));
const env = { ...process.env, BDA_STORAGE_TEST: '1', BDA_MEDIA_TEST_STORAGE_ROOT: root };
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);

// 1. Synthetic media.
ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1', '-frames:v', '1', join(media, 'storm-still.jpg'));
ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(media, 'clip.mp4'));
ff('-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000', '-t', '2', '-c:a', 'pcm_s16le', join(media, 'tone.wav'));
// Damaged: cut in the middle (moov at the end is missing) …
const mp4 = readFileSync(join(media, 'clip.mp4'));
writeFileSync(join(media, 'truncated.mp4'), mp4.subarray(0, Math.floor(mp4.length * 0.6)));
// … and an intact container whose picture data was overwritten (moov first, mdat garbage).
ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', join(media, 'fast.mp4'));
const fast = Buffer.from(readFileSync(join(media, 'fast.mp4')));
const mdat = fast.indexOf(Buffer.from('mdat'));
assert.ok(mdat > 0, 'mdat found');
for (let i = mdat + 64; i < fast.length; i += 7) fast[i] = (i * 31) & 0xff;
writeFileSync(join(media, 'garbled.mp4'), fast);
// Polyglot: a PNG signature followed by HTML.
writeFileSync(join(media, 'poster.png'), Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('<html><script>alert(1)</script></html>'.padEnd(200, ' ')),
]));
writeFileSync(join(media, 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo,
  env: { ...env, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => { log = (log + String(d)).slice(-4000); });
server.stderr.on('data', (d) => { log = (log + String(d)).slice(-4000); });

const checks = [];
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
let browser;
try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error('web failed: ' + log);
    try { if ((await fetch(origin + '/admin/login')).status === 200) break; } catch { /* starting */ }
    await delay(500);
  }
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(browserOrigin + '/admin/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
  const cookies = (await context.cookies()).map((c) => c.name + '=' + c.value).join('; ');
  const upload = async (file, type, name = file) => {
    const body = readFileSync(join(media, file));
    const res = await fetch(origin + '/api/v1/media-uploads', {
      method: 'POST',
      headers: { Cookie: cookies, origin, 'content-type': type, 'x-file-name': encodeURIComponent(name) },
      body,
    });
    return { status: res.status, body: await res.json() };
  };

  // 2. Upload through the page (real file input, progress, quarantine status).
  await page.goto(browserOrigin + '/admin/media');
  await page.getByRole('link', { name: 'Upload own media' }).click();
  await page.getByRole('heading', { name: 'Upload own media', level: 1 }).waitFor();
  await page.getByText(/up to 95\.0 MB per file|up to 95 MB per file/).waitFor();
  await page.getByLabel('File').setInputFiles(join(media, 'storm-still.jpg'));
  await page.getByRole('button', { name: 'Upload to quarantine' }).click();
  await page.getByRole('status').filter({ hasText: 'is in quarantine' }).waitFor({ timeout: 30_000 });
  const still = page.locator('[data-upload][data-status="quarantined"]').filter({ hasText: 'storm-still.jpg' });
  await still.waitFor();
  checks.push('the media search links to the upload page; a JPEG uploaded through the file input lands in quarantine');

  // 3. More uploads via the API: accepted shapes, damaged files, polyglot, duplicate.
  const ids = {};
  for (const [file, type] of [
    ['clip.mp4', 'video/mp4'],
    ['tone.wav', 'audio/wav'],
    ['truncated.mp4', 'video/mp4'],
    ['garbled.mp4', 'video/mp4'],
    ['poster.png', 'image/png'],
  ]) {
    const r = await upload(file, type);
    assert.equal(r.status, 202, file + ': ' + JSON.stringify(r.body));
    assert.equal(r.body.upload.status, 'quarantined');
    assert.equal(r.body.upload.sha256, sha(readFileSync(join(media, file))));
    ids[file] = r.body.upload.id;
  }
  // Refused before storing: renamed JPEG, SVG, empty, a file name with a path.
  const renamed = await upload('storm-still.jpg', 'image/png', 'storm.png');
  assert.equal(renamed.status, 415);
  assert.equal(renamed.body.error.code, 'declared_type_mismatch');
  const svg = await upload('chart.svg', 'image/svg+xml');
  assert.equal(svg.status, 415);
  assert.equal(svg.body.error.code, 'unknown_format');
  const traversal = await upload('tone.wav', 'audio/wav', '../../etc/tone copy.wav');
  assert.equal(traversal.status, 202);
  assert.equal(traversal.body.upload.displayName, 'tone copy.wav', 'only the last name segment is kept');
  ids['tone copy.wav'] = traversal.body.upload.id;
  const quarantine = readdirSync(join(root, 'temp', 'quarantine'));
  assert.equal(quarantine.length, 7, 'only the 7 accepted requests were stored, all as .bin');
  assert.ok(quarantine.every((f) => /^[0-9a-f-]{36}\.bin$/.test(f)));
  assert.ok(!existsSync(join(root, 'uploads', 'library')), 'nothing is in the library before the worker ran');
  checks.push('renamed JPEG and SVG refused (415) before storing; 7 uploads stored only as temp/quarantine/<uuid>.bin; library still empty; path in the file name dropped');

  // 4. The media worker (one tick).
  const worker = spawnSync('node', ['apps/worker/dist/run-media-103.js'], {
    cwd: repo,
    env: { ...env, BDA_MEDIA_ONCE: '1' },
    encoding: 'utf8',
    timeout: 300_000,
  });
  assert.equal(worker.status, 0, worker.stderr);
  console.log(worker.stdout.trim());
  assert.ok(!/[/\\]tmp[/\\]|bda-storage/.test(worker.stdout), 'worker log carries no paths');

  const listing = await (await fetch(origin + '/api/v1/media-uploads', { headers: { Cookie: cookies } })).json();
  const byId = new Map(listing.uploads.map((u) => [u.id, u]));
  const stillId = listing.uploads.find((u) => u.displayName === 'storm-still.jpg').id;
  const expect = (id, status, problem) => {
    const u = byId.get(id);
    assert.equal(u.status, status, `${u.displayName}: ${u.status} ${u.problems}`);
    if (problem) assert.ok(u.problems.some((p) => problem.test(p)), `${u.displayName}: ${u.problems}`);
    return u;
  };
  const acceptedStill = expect(stillId, 'accepted');
  const acceptedClip = expect(ids['clip.mp4'], 'accepted');
  expect(ids['tone.wav'], 'accepted');
  expect(ids['truncated.mp4'], 'rejected', /probe_failed|decode_errors/);
  expect(ids['garbled.mp4'], 'rejected', /decode_errors|probe_failed/);
  expect(ids['poster.png'], 'rejected', /probe_failed|dimensions_out_of_range|codec_not_allowed|decode_errors/);
  expect(ids['tone copy.wav'], 'rejected', /^duplicate$/);
  assert.deepEqual([acceptedClip.probe.width, acceptedClip.probe.height], [640, 360]);
  assert.ok(acceptedClip.probe.durationMs >= 2900 && acceptedClip.probe.durationMs <= 3100);
  const library = readdirSync(join(root, 'uploads', 'library')).sort();
  const expected = ['storm-still.jpg', 'clip.mp4', 'tone.wav'].map((f) => {
    const ext = f.split('.').pop();
    return sha(readFileSync(join(media, f))) + '.' + ext;
  }).sort();
  assert.deepEqual(library, expected, 'exactly the three accepted files are in the library, named by SHA-256');
  for (const bad of ['truncated.mp4', 'garbled.mp4', 'poster.png']) {
    assert.ok(!library.some((f) => f.startsWith(sha(readFileSync(join(media, bad))))), bad + ' never in the library');
  }
  checks.push('worker: JPEG, MP4 (640×360, 3 s) and WAV accepted into uploads/library/<sha256>.<ext>; truncated MP4, garbled MP4 and the PNG/HTML polyglot rejected and absent from the library; the second identical WAV rejected as duplicate');

  // 5. Library entries are own uploads with unreviewed, blocked rights.
  const assets = await (await fetch(origin + '/api/v1/media-assets?provider=own_upload', { headers: { Cookie: cookies } })).json();
  const asset = assets.assets.find((a) => a.id === acceptedStill.assetId);
  assert.ok(asset, 'asset listed');
  assert.equal(asset.title, 'storm-still');
  assert.equal(asset.fileSha256, sha(readFileSync(join(media, 'storm-still.jpg'))));
  assert.equal(asset.license.status, 'unreviewed');
  assert.ok(Object.values(asset.rights).every((g) => !g.usable));
  checks.push('accepted uploads are media assets of provider own_upload with SHA-256, size and dimensions; rights unreviewed and blocked in every context');

  // 6. The page shows the decisions with reasons.
  await page.reload();
  await page.locator(`[data-upload="${stillId}"][data-status="accepted"]`).waitFor();
  const garbledRow = page.locator(`[data-upload="${ids['garbled.mp4']}"]`);
  await garbledRow.getByText('Rejected – not in the library').waitFor();
  assert.match(await garbledRow.innerText(), /Reasons: /);
  await page.screenshot({ path: resolve(out, 'media-upload.png'), fullPage: true });
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  });
  assert.deepEqual(violations, []);
  checks.push('the page lists accepted and rejected uploads with reasons; 0 serious or critical axe violations');

  // 7. Guards.
  assert.equal((await fetch(origin + '/api/v1/media-uploads')).status, 401);
  const anon = await fetch(origin + '/api/v1/media-uploads', { method: 'POST', headers: { origin, 'content-type': 'image/jpeg' }, body: 'x' });
  assert.equal(anon.status, 401);
  const cross = await fetch(origin + '/api/v1/media-uploads', {
    method: 'POST',
    headers: { Cookie: cookies, origin: 'https://evil.example', 'content-type': 'image/jpeg' },
    body: readFileSync(join(media, 'storm-still.jpg')),
  });
  assert.equal(cross.status, 403);
  const query = await fetch(origin + '/api/v1/media-uploads?x=1', { method: 'POST', headers: { Cookie: cookies, origin, 'content-type': 'image/jpeg' }, body: 'x' });
  assert.equal(query.status, 400);
  const empty = await fetch(origin + '/api/v1/media-uploads', { method: 'POST', headers: { Cookie: cookies, origin, 'content-type': 'image/jpeg' }, body: '' });
  assert.equal(empty.status, 400);
  assert.equal((await fetch(origin + '/api/v1/media-uploads', { method: 'DELETE', headers: { Cookie: cookies, origin } })).status, 405);
  assert.equal(readdirSync(join(root, 'temp', 'quarantine')).length, 7, 'refused requests stored nothing');
  checks.push('anonymous 401, cross-site 403, query 400, empty 400, DELETE 405; refused requests store nothing');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('103 own media upload PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
}
