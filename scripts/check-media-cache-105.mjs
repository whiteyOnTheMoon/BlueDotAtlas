// Roadmap 105: the media cache end to end with the real fetch and check workers (ffmpeg),
// PostgreSQL and the 028 storage, against a synthetic provider (fixed host, synthetic files
// made with ffmpeg, no internet). Checks: length/hash-checked download, check like an upload,
// publish as cache/media/<sha>.<ext>; no second download of a cached asset; the same bytes for
// another asset stored once; a missing file triggers a controlled re-fetch; a different file
// than the reviewed version, unsupported or damaged files and exhausted retries fail; unused
// unreferenced files expire, files approved for a project stay.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getMediaAsset,
  getMediaCache,
  openDatabase,
  requestMediaCache,
} from '../packages/db/dist/index.js';
import { MediaRegistry } from '../packages/providers/dist/media/index.js';
import { LocalStorage } from '../packages/storage/dist/index.js';
import { expireAndCleanCache, runCacheCheckTick, verifyCache } from '../apps/worker/dist/media-cache-105.js';
import { runFetchTick } from '../apps/worker/dist/media-fetch-105.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-media-cache-105-qa');
mkdirSync(out, { recursive: true });
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (process.env.BDA_DB_TEST !== '1' || !['localhost', '127.0.0.1'].includes(dbUrl.hostname) || dbUrl.pathname !== '/bda_test') {
  throw new Error('105 runs only against the disposable bda_test database');
}
process.env.BDA_STORAGE_TEST = '1';
const root = mkdtempSync(join(tmpdir(), 'bda-storage-028-cache105-'));
chmodSync(root, 0o700);
const storage = await LocalStorage.openIsolatedTestRoot(root);
const media = mkdtempSync(join(tmpdir(), 'bda-105-media-'));
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const tag = Date.now().toString(36);

// Synthetic provider files, unique per run (a box at a run-specific position): the cache is
// shared by SHA-256, so identical bytes from an earlier run in the same database would be reused.
const n = Number(BigInt(Date.now()) % 500n);
const mark = ['-vf', `drawbox=x=${n}:y=${n % 300}:w=40:h=40:color=red@1:t=fill`];
ff('-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=1', ...mark, '-frames:v', '1', join(media, 'still.jpg'));
ff('-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', ...mark, '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(media, 'clip.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=1', ...mark, '-frames:v', '1', join(media, 'other.jpg'));
const bytes = {
  still: readFileSync(join(media, 'still.jpg')),
  clip: readFileSync(join(media, 'clip.mp4')),
  other: readFileSync(join(media, 'other.jpg')),
  gif: Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200, 1)]),
};
// Damaged: an MP4 cut in the middle (the index at the end is missing).
const plain = join(media, 'plain.mp4');
ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', plain);
const p = readFileSync(plain);
bytes.truncated = p.subarray(0, Math.floor(p.length * 0.6));

// The synthetic provider: one fixed host, files by id, a request counter per id.
const HOST = 'media.qa-105.example';
const files = new Map();
const requests = new Map();
const adapter = {
  id: 'qa_cache_provider',
  name: 'QA cache provider',
  kinds: ['image', 'video'],
  optional: true,
  hosts: [HOST],
  keyVariable: null,
  termsUrl: `https://${HOST}/terms`,
  termsSummary: 'Synthetic files for the 105 check.',
  termsCheckedOn: '2026-12-14',
  async search() { return { provider: this.id, candidates: [], total: 0, page: 1, hasMore: false }; },
  async details(id) {
    return {
      provider: this.id, providerAssetId: id, kind: 'image', title: id, description: null, creator: null,
      originUrl: `https://${HOST}/items/${id}`, publishedAt: null, width: null, height: null, durationMs: null,
      preview: null, tags: [],
      renditions: [{ id: 'orig', url: `https://${HOST}/files/${id}`, mimeType: null, width: null, height: null, sizeBytes: null, durationMs: null }],
      license: { licenseKind: 'unknown', licenseName: null, licenseUrl: null, attribution: null, notes: [] },
    };
  },
};
const fetchImpl = async (url) => {
  const id = new URL(url).pathname.split('/').pop();
  requests.set(id, (requests.get(id) ?? 0) + 1);
  const f = files.get(id);
  if (!f) return new Response('missing', { status: 404 });
  if (f.status) return new Response('busy', { status: f.status });
  return new Response(f.body, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-length': String(f.body.length) } });
};
const registry = new MediaRegistry([adapter], { env: {}, fetchImpl, timeoutMs: 60_000 });

const conn = openDatabase();
const checks = [];
const asset = (id, kind = 'image', fileSha256 = null) => createMediaAsset(conn, {
  provider: 'qa_cache_provider', providerAssetId: id, kind, title: 'QA 105 ' + id, originUrl: `https://${HOST}/items/${id}`,
  creator: null, mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg', fileSha256, sizeBytes: null, durationMs: null, width: null, height: null,
});
const fetchTick = () => runFetchTick(conn, storage, registry, 'qa-fetch');
const checkTick = () => runCacheCheckTick(conn, storage, 'qa-media');
const cache = async (id) => getMediaCache(conn, id);
const due = (ids) => conn.pool.query('UPDATE media_cache SET next_attempt_at = now() WHERE asset_id = ANY($1::uuid[])', [ids]);
const cacheFiles = () => (existsSync(join(root, 'cache', 'media')) ? readdirSync(join(root, 'cache', 'media')).sort() : []);

try {
  // Leftovers of earlier runs in the same database must not be picked up.
  await conn.pool.query(`UPDATE media_cache SET next_attempt_at = now() + interval '1 day' WHERE status IN ('requested','downloaded')`);
  const ids = {};
  for (const [name, body] of Object.entries(bytes)) files.set(`${name}-${tag}`, { body });
  files.set(`twin-${tag}`, { body: bytes.still });
  files.set(`busy-${tag}`, { status: 503 });
  ids.still = (await asset(`still-${tag}`)).id;
  ids.clip = (await asset(`clip-${tag}`, 'video')).id;

  // 1. Approving requests the files; fetch → check → ready.
  const { project } = await createProject(conn, { title: 'QA 105 Cache ' + tag });
  await decideProjectMedia(conn, project.id, { assetIds: [ids.still, ids.clip], decision: 'approved', note: null });
  assert.equal((await cache(ids.still)).status, 'requested');
  const fetched = await fetchTick();
  assert.deepEqual(fetched.map((r) => r.result).sort(), ['downloaded', 'downloaded']);
  assert.equal((await cache(ids.clip)).status, 'downloaded');
  assert.equal(readdirSync(join(root, 'temp', 'fetch')).length, 2);
  const checked = await checkTick();
  assert.deepEqual(checked.map((r) => r.result).sort(), ['ready', 'ready']);
  const still = await cache(ids.still);
  assert.equal(still.sha256, sha(bytes.still));
  assert.equal(still.sizeBytes, bytes.still.length);
  assert.equal(still.cacheKey, `cache/media/${sha(bytes.still)}.jpg`);
  assert.equal((await cache(ids.clip)).cacheKey, `cache/media/${sha(bytes.clip)}.mp4`);
  assert.deepEqual(cacheFiles(), [`${sha(bytes.still)}.jpg`, `${sha(bytes.clip)}.mp4`].sort());
  assert.equal(sha(readFileSync(join(root, 'cache', 'media', `${sha(bytes.still)}.jpg`))), sha(bytes.still));
  assert.equal((await getMediaAsset(conn, ids.still)).fileSha256, sha(bytes.still), 'asset gets its file version');
  checks.push('approving two provider assets queues them; media-fetch downloads with length and SHA-256; the media worker checks them like uploads and publishes cache/media/<sha>.jpg|mp4; the asset records its SHA-256');

  // 2. Reuse: no second download.
  const before = requests.get(`still-${tag}`);
  await requestMediaCache(conn, [ids.still]);
  assert.equal((await fetchTick()).length, 0);
  assert.equal(requests.get(`still-${tag}`), before);
  ids.twin = (await asset(`twin-${tag}`)).id;
  await requestMediaCache(conn, [ids.twin]);
  const twin = await fetchTick();
  assert.deepEqual(twin.map((r) => r.result), ['reused']);
  assert.equal((await cache(ids.twin)).cacheKey, still.cacheKey);
  assert.equal((await cache(ids.twin)).status, 'ready');
  assert.equal(cacheFiles().length, 2, 'the same bytes are stored once');
  checks.push('a cached asset is not downloaded again; another asset with the same bytes reuses the checked file (no second check, no second copy)');

  // 3. Missing file → controlled re-fetch → ready again.
  rmSync(join(root, 'cache', 'media', `${sha(bytes.clip)}.mp4`));
  await conn.pool.query('UPDATE media_cache SET verified_at = now() - interval \'2 days\' WHERE asset_id = $1', [ids.clip]);
  const verified = await verifyCache(conn, storage);
  assert.deepEqual(verified.filter((v) => v.assetId === ids.clip).map((v) => v.result), ['file_missing']);
  assert.equal((await cache(ids.clip)).status, 'requested');
  const clipRequests = requests.get(`clip-${tag}`);
  assert.deepEqual((await fetchTick()).map((r) => r.result), ['downloaded']);
  assert.equal(requests.get(`clip-${tag}`), clipRequests + 1);
  assert.deepEqual((await checkTick()).map((r) => r.result), ['ready']);
  assert.equal(sha(readFileSync(join(root, 'cache', 'media', `${sha(bytes.clip)}.mp4`))), sha(bytes.clip));
  checks.push('a missing cached file is detected by the check and fetched again (one new download), checked and published under the same key');

  // 4. Refusals: different file than the reviewed version, unsupported, damaged, retries.
  ids.changed = (await asset(`other-${tag}`, 'image', sha(Buffer.from('reviewed version')))).id;
  ids.gif = (await asset(`gif-${tag}`)).id;
  ids.truncated = (await asset(`truncated-${tag}`, 'video')).id;
  ids.busy = (await asset(`busy-${tag}`)).id;
  ids.gone = (await asset(`gone-${tag}`)).id;
  await requestMediaCache(conn, [ids.changed, ids.gif, ids.truncated, ids.busy, ids.gone]);
  await fetchTick();
  await checkTick();
  const state = async (id) => { const c = await cache(id); return [c.status, c.reason]; };
  assert.deepEqual(await state(ids.changed), ['failed', 'hash_mismatch']);
  assert.deepEqual(await state(ids.gif), ['failed', 'unsupported_format']);
  assert.equal((await state(ids.truncated))[0], 'failed');
  assert.match((await state(ids.truncated))[1], /probe_failed|decode_errors/);
  assert.deepEqual(await state(ids.gone), ['failed', 'provider_not_found']);
  assert.deepEqual(await state(ids.busy), ['requested', 'rate_limited']);
  for (let i = 0; i < 2; i++) { await due([ids.busy]); await fetchTick(); }
  assert.deepEqual(await state(ids.busy), ['failed', 'attempts_exhausted']);
  assert.equal(requests.get(`busy-${tag}`), 3, 'three attempts, then it stops');
  assert.equal(cacheFiles().length, 2, 'nothing refused reaches the cache');
  checks.push('refused: a file different from the reviewed SHA-256 (hash_mismatch), a GIF (unsupported_format), a truncated MP4 (probe/decode), a vanished item (provider_not_found); a busy provider is retried with back-off and given up after 3 attempts; none reach cache/media');

  // 5. Expiry: unused unreferenced files expire and are removed; approved ones stay.
  await conn.pool.query(`UPDATE media_cache SET ready_at = now() - interval '30 days', last_used_at = NULL WHERE asset_id = ANY($1::uuid[])`, [[ids.still, ids.twin, ids.clip]]);
  // The twin is the only unreferenced user of the still's file; the still itself is approved.
  const ex1 = await expireAndCleanCache(conn, storage);
  assert.deepEqual(ex1.expired, [ids.twin]);
  assert.equal((await cache(ids.still)).status, 'ready');
  assert.ok(existsSync(join(root, 'cache', 'media', `${sha(bytes.still)}.jpg`)), 'still referenced by the approved asset');
  // Unapprove the still: now nothing references its file → expired and removed.
  await decideProjectMedia(conn, project.id, { assetIds: [ids.still], decision: 'remove', note: null });
  const old = new Date(Date.now() - 3 * 3600 * 1000);
  utimesSync(join(root, 'cache', 'media', `${sha(bytes.still)}.jpg`), old, old);
  const ex2 = await expireAndCleanCache(conn, storage);
  assert.deepEqual(ex2.expired, [ids.still]);
  assert.ok(ex2.removed.includes(`cache/media/${sha(bytes.still)}.jpg`), JSON.stringify(ex2));
  assert.equal((await cache(ids.clip)).status, 'ready', 'the approved clip stays');
  assert.ok(existsSync(join(root, 'cache', 'media', `${sha(bytes.clip)}.mp4`)));
  // Requested again later: fetched again (the file is gone).
  await requestMediaCache(conn, [ids.still]);
  const stillRequests = requests.get(`still-${tag}`);
  assert.deepEqual((await fetchTick()).map((r) => r.result), ['downloaded']);
  assert.equal(requests.get(`still-${tag}`), stillRequests + 1);
  assert.deepEqual((await checkTick()).map((r) => r.result), ['ready']);
  checks.push('unreferenced files unused for 14 days expire and are removed by the 028 cleanup (DB reference check); files approved for a project stay; an expired asset requested again is fetched again');

  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', checks }, null, 2) + '\n');
  console.log('105 media cache PASS:\n- ' + checks.join('\n- '));
} finally {
  await conn.pool.end();
}
