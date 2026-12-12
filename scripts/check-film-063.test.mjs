// Roadmap 063: candidate staging plan, streamed download with cap and runner boundary (no network, no media).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { approvedPlan, downloadTo, loadCandidates, loadRights, stage, stageApproved, stagePlan } from './stage-film-063.mjs';

test('063 candidates: private review scope, unique ids, only NASA SVS https mp4', () => {
  const doc = loadCandidates();
  assert.equal(doc.publication_authorized, false);
  const plan = stagePlan(doc);
  assert.equal(plan.length, 20);
  for (const item of plan) assert.match(item.url, /^https:\/\/svs\.gsfc\.nasa\.gov\/vis\/.+\.mp4$/);
  const bad = { ...doc, candidates: [{ id: 'K99-EVIL', url: 'https://example.com/x.mp4' }] };
  assert.throws(() => stagePlan(bad), /not allow-listed/);
  assert.throws(() => stagePlan({ ...doc, candidates: [doc.candidates[0], doc.candidates[0]] }), /duplicate/);
});

const body = (...chunks) => (async function* () { for (const c of chunks) yield c; })();

test('063 download streams to disk with a hard cap and records failures without stopping', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'c063-'));
  try {
    const pin = await downloadTo('https://svs.gsfc.nasa.gov/x.mp4', join(dir, 'a.mp4'), 100, async () => ({ status: 200, body: body(Buffer.from('abc'), Buffer.from('def')) }));
    assert.deepEqual(pin, { bytes: 6, sha256: 'bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721' });
    await assert.rejects(downloadTo('https://svs.gsfc.nasa.gov/y.mp4', join(dir, 'b.mp4'), 4, async () => ({ status: 200, body: body(Buffer.alloc(8)) })), /size cap/);
    await assert.rejects(downloadTo('https://svs.gsfc.nasa.gov/z.mp4', join(dir, 'c.mp4'), 4, async () => ({ status: 403, body: null })), /HTTP 403/);

    const root = join(dir, 'proj');
    mkdirSync(join(root, '.private-046', 'stage'), { recursive: true, mode: 0o700 });
    const doc = loadCandidates();
    doc.candidates = doc.candidates.slice(0, 2);
    let n = 0;
    const pins = await stage({ root, doc, fetchImpl: async () => (++n === 1 ? { status: 403, body: null } : { status: 200, body: body(Buffer.from('mp4')) }) });
    assert.deepEqual(pins.map((p) => p.status), ['failed', 'staged']);
    const saved = JSON.parse(readFileSync(join(root, '.private-046/stage/film/.candidates-063/pins.json'), 'utf8'));
    assert.equal(saved.pins[0].reason, 'HTTP 403');
    await assert.rejects(stage({ root, doc, fetchImpl: async () => ({ status: 200, body: body(Buffer.from('x')) }) }), /refusing to overwrite/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('063 VPS runner stays private, offline for review and never overwrites', () => {
  const sh = readFileSync(new URL('./run-film-063-candidates.sh', import.meta.url), 'utf8');
  for (const needle of ['test "$root" = "$HOME/www/blueDotAtlas"', 'git check-ignore -q "$private_root/stage"', 'BDA_FILM_063_STAGE=TRUE',
    'refuse overwrite', '--network none', '--read-only', '--cap-drop ALL', '--memory 512m', 'org.opencontainers.image.revision']) {
    assert.ok(sh.includes(needle), 'runner lost: ' + needle);
  }
  assert.ok(!/docker (system|image|container) prune|compose |rm -rf/.test(sh));
});

test('063 rights manifest: 20 owner-approved private clips with pinned SHA, no audio, conditions kept', () => {
  const doc = loadRights();
  assert.equal(doc.publication_authorized, false);
  const plan = approvedPlan(doc);
  assert.equal(plan.length, 20);
  for (const a of doc.assets) {
    assert.equal(a.technical.audio_streams, 0);
    assert.match(a.operator_viewing_approval, /alle passen/i);
    assert.ok(a.conditions.some((c) => /never use any audio/.test(c)));
  }
  const ian = doc.assets.find((a) => a.asset_id === 'F063-K1-SVS5131-IAN');
  assert.equal(ian.usable_from_s, 5);
  assert.ok(ian.conditions.some((c) => /CIRA/.test(c)));
  const bad = { ...doc, assets: [{ ...doc.assets[0], rights_status: 'PENDING' }] };
  assert.throws(() => approvedPlan(bad), /not approved/);
});

test('063 approved staging verifies pinned SHA, keeps verified files and resumes after failures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm063-'));
  try {
    const root = join(dir, 'proj');
    mkdirSync(join(root, '.private-046', 'stage'), { recursive: true, mode: 0o700 });
    const good = Buffer.from('clip-a'), other = Buffer.from('clip-b');
    const sha = (b) => createHash('sha256').update(b).digest('hex');
    const asset = (id, b) => ({
      asset_id: id, rights_status: 'APPROVED', approval_scope: 'PRIVATE_INTERNAL_TEST_ONLY', source_audio_allowed: false,
      download_url: `https://svs.gsfc.nasa.gov/vis/${id}.mp4`, technical: { bytes: b.length, sha256: sha(b) },
    });
    const doc = { publication_authorized: false, assets: [asset('F063-K1-A', good), asset('F063-K2-B', other)] };
    // First run: A ok, B served with wrong bytes -> failed, no file left behind.
    let r = await stageApproved({ root, doc, fetchImpl: async (u) => ({ status: 200, body: body(u.includes('K1') ? good : Buffer.from('xxxxxx')) }) });
    assert.deepEqual(r.map((x) => x.status), ['staged', 'failed']);
    const dirFilm = join(root, '.private-046/stage/film/.private-063');
    assert.ok(existsSync(join(dirFilm, 'F063-K1-A.mp4')) && !existsSync(join(dirFilm, 'F063-K2-B.mp4')) && !existsSync(join(dirFilm, 'F063-K2-B.mp4.part')));
    // Rerun: A kept (not fetched again), B now correct.
    let fetched = [];
    r = await stageApproved({ root, doc, fetchImpl: async (u) => { fetched.push(u); return { status: 200, body: body(other) }; } });
    assert.deepEqual(r.map((x) => x.status), ['kept', 'staged']);
    assert.deepEqual(fetched.length, 1);
    // A tampered existing file is refused, never silently replaced.
    writeFileSync(join(dirFilm, 'F063-K1-A.mp4'), 'evil!!');
    await assert.rejects(stageApproved({ root, doc, fetchImpl: async () => ({ status: 200, body: body(good) }) }), /wrong SHA-256/);
  } finally {
    process.exitCode = 0;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('063 daily-updated clip is pinned on first fetch and then held to that pin', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'd063-'));
  try {
    const root = join(dir, 'proj');
    mkdirSync(join(root, '.private-046', 'stage'), { recursive: true, mode: 0o700 });
    const doc = { publication_authorized: false, assets: [{
      asset_id: 'F063-K7-DAILY', rights_status: 'APPROVED', approval_scope: 'PRIVATE_INTERNAL_TEST_ONLY', source_audio_allowed: false,
      pin_policy: 'updated_daily_pin_on_stage', download_url: 'https://svs.gsfc.nasa.gov/vis/k7.mp4',
      technical: { bytes: 3, sha256: 'a'.repeat(64), max_bytes: 100 },
    }] };
    const today = Buffer.from('version-of-today');
    let r = await stageApproved({ root, doc, fetchImpl: async () => ({ status: 200, body: body(today) }) });
    assert.equal(r[0].status, 'staged');
    const pins = JSON.parse(readFileSync(join(root, '.private-046/stage/film/.private-063/daily-pins.json'), 'utf8'));
    assert.equal(pins['F063-K7-DAILY'].bytes, today.length);
    assert.equal(pins['F063-K7-DAILY'].sameAsReviewed, false);
    r = await stageApproved({ root, doc, fetchImpl: async () => { throw new Error('must not refetch'); } });
    assert.equal(r[0].status, 'kept');
    // A daily clip larger than max_bytes is refused (fresh project, nothing pinned yet).
    const root2 = join(dir, 'proj2');
    mkdirSync(join(root2, '.private-046', 'stage'), { recursive: true, mode: 0o700 });
    const capped = { ...doc, assets: [{ ...doc.assets[0], technical: { ...doc.assets[0].technical, max_bytes: 5 } }] };
    r = await stageApproved({ root: root2, doc: capped, fetchImpl: async () => ({ status: 200, body: body(today) }) });
    assert.equal(r[0].status, 'failed');
    assert.match(r[0].reason, /size cap/);
    assert.ok(!existsSync(join(root2, '.private-046/stage/film/.private-063/F063-K7-DAILY.mp4')));
  } finally {
    process.exitCode = 0;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('063 Gemini fetch: cached per unit, never refetched, key never printed, cap enforced, plan offline', async () => {
  const { spawn, spawnSync } = await import('node:child_process');
  const repo = new URL('..', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'gem063-'));
  const server = `
import base64, json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.headers.get('x-goog-api-key') == 'k-secret-123'
        json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        out = {'candidates': [{'content': {'parts': [{'inlineData': {'mimeType': 'audio/L16;rate=24000', 'data': base64.b64encode(b'\\x01\\x00' * 2400).decode()}}]}}]}
        b = json.dumps(out).encode(); self.send_response(200); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
s = HTTPServer(('127.0.0.1', 0), H); print(s.server_address[1], flush=True); s.serve_forever()
`;
  const srv = spawn('python3', ['-I', '-c', server], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const port = await new Promise((res) => srv.stdout.once('data', (d) => res(String(d).trim())));
    const env = { PATH: process.env.PATH, GEMINI_API_KEY: 'k-secret-123', BDA_GEMINI_FETCH: 'TRUE', BDA_GEMINI_PAUSE_SECONDS: '0',
      BDA_GEMINI_API_BASE: `http://127.0.0.1:${port}/v1beta`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', PYTHONDONTWRITEBYTECODE: '1' };
    const run = (args, extra = {}) => spawnSync('python3', ['-I', 'scripts/fetch-tts-gemini-063.py', ...args], { cwd: repo, encoding: 'utf8', env: { ...env, ...extra } });
    const plan = spawnSync('python3', ['-I', 'scripts/fetch-tts-gemini-063.py', '--plan'], { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(plan.status, 0, plan.stderr);
    assert.ok(plan.stdout.includes('"--all"') && plan.stdout.includes('estimatedPaidUsd'));
    const cache = join(dir, 'cache');
    let r = run(['--sample', cache]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /15 fetched, 0 already cached/);
    r = run(['--sample', cache]);
    assert.match(r.stdout, /0 fetched, 15 already cached/);
    r = run(['--all', cache], { BDA_GEMINI_MAX_REQUESTS: '3' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /request cap 3 reached/);
    for (const out of [plan.stdout, r.stdout, r.stderr]) assert.ok(!out.includes('k-secret-123'), 'API key must never be printed');
    const noKey = run(['--sample', cache], { GEMINI_API_KEY: '' });
    assert.match(noKey.stderr, /GEMINI_API_KEY is not set/);
    const ex = run(['--export', cache, join(dir, 'out')]);
    assert.equal(ex.status, 0, ex.stderr);
    assert.match(ex.stdout, /gemini-chapter1-Kore\.wav/);
  } finally {
    srv.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('063 Gemini runner keeps the key private and the network to the fetch only', () => {
  const sh = readFileSync(new URL('./run-gemini-063.sh', import.meta.url), 'utf8');
  for (const needle of ['.env.gemini', '600:$uid', '--env-file "$keyfile"', 'BDA_GEMINI_FETCH=TRUE', 'BDA_GEMINI_MAX_REQUESTS', '--read-only', '--cap-drop ALL', '--user "$uid:$gid"']) {
    assert.ok(sh.includes(needle), needle);
  }
  assert.ok(!/cat "\$keyfile"|echo .*GEMINI_API_KEY|set -x/.test(sh), 'never print the key');
  const film = readFileSync(new URL('./run-film-063.sh', import.meta.url), 'utf8');
  assert.ok(film.includes('target=/gemini,readonly') && film.includes('v2g)'));
});

test('063 Gemini: answers without audio are retried, years reworded, a stubborn unit is skipped (not blocking the rest)', async () => {
  const { spawn, spawnSync } = await import('node:child_process');
  const repo = new URL('..', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'gem063b-'));
  const refuse = join(dir, 'refuse-polo');
  writeFileSync(refuse, '');
  // Like the real API on 07.12.2026: finishReason OTHER, no audio, for some texts.
  const server = `
import base64, json, os, re, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        text = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['contents'][0]['parts'][0]['text']
        refuse = re.search(r'\\b20\\d\\d\\b', text) or ('Its name was Polo.' in text and os.path.exists(sys.argv[1]))
        part = {'inlineData': {'mimeType': 'audio/L16;rate=24000', 'data': base64.b64encode(b'\\x01\\x00' * 2400).decode()}}
        out = {'candidates': [{'finishReason': 'OTHER', 'content': {'parts': []}}]} if refuse else {'candidates': [{'content': {'parts': [part]}}]}
        b = json.dumps(out).encode(); self.send_response(200); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
s = HTTPServer(('127.0.0.1', 0), H); print(s.server_address[1], flush=True); s.serve_forever()
`;
  const srv = spawn('python3', ['-I', '-c', server, refuse], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const port = await new Promise((res) => srv.stdout.once('data', (d) => res(String(d).trim())));
    const env = { PATH: process.env.PATH, GEMINI_API_KEY: 'k-secret-123', BDA_GEMINI_FETCH: 'TRUE', BDA_GEMINI_PAUSE_SECONDS: '0', BDA_GEMINI_RETRY_SECONDS: '0',
      BDA_GEMINI_API_BASE: `http://127.0.0.1:${port}/v1beta`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', PYTHONDONTWRITEBYTECODE: '1' };
    const cache = join(dir, 'cache');
    const run = () => spawnSync('python3', ['-I', 'scripts/fetch-tts-gemini-063.py', '--sample', cache], { cwd: repo, encoding: 'utf8', env });
    let r = run();
    assert.notEqual(r.status, 0, 'a missing unit must still fail the run');
    assert.match(r.stderr, /1 unit\(s\) without audio after retries/);
    assert.match(r.stderr, /Its name was Polo\./);
    assert.match(r.stdout, /years spoken as words/, 'the 2026 sentence got audio via the reworded request');
    assert.match(r.stdout, /15\/15/, 'units after the refused one were still fetched');
    const metas = readdirSync(cache).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(cache, f), 'utf8')));
    assert.equal(metas.length, 14);
    const reworded = metas.find((m) => m.spokenAs);
    assert.equal(reworded.text, 'In September 2026, a tropical storm formed off the Pacific coast of Mexico.', 'cache keeps the original script text');
    assert.equal(reworded.spokenAs, 'In September twenty twenty-six, a tropical storm formed off the Pacific coast of Mexico.');
    rmSync(refuse);
    r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 fetched, 14 already cached/, 'a rerun only fetches the missing unit');
    assert.ok(!(r.stdout + r.stderr).includes('k-secret-123'));
  } finally {
    srv.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

// VPS 10.12.2026: run 02 aborted at 99/102 on "TimeoutError: The read operation timed out".
test('063 Gemini: a read timeout is retried, not fatal for the whole run', async () => {
  const { spawn, spawnSync } = await import('node:child_process');
  const repo = new URL('..', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'gem063t-'));
  const server = `
import base64, json, time
from http.server import BaseHTTPRequestHandler, HTTPServer
seen = set()
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        text = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['contents'][0]['parts'][0]['text']
        if text not in seen and len(seen) == 2:
            seen.add(text); time.sleep(2.5); return   # third unit: first answer is too slow
        seen.add(text)
        part = {'inlineData': {'mimeType': 'audio/L16;rate=24000', 'data': base64.b64encode(b'\\x01\\x00' * 2400).decode()}}
        b = json.dumps({'candidates': [{'content': {'parts': [part]}}]}).encode()
        try:
            self.send_response(200); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
        except BrokenPipeError:
            pass   # a queued retry whose client already timed out
    def finish(self):
        try: super().finish()
        except BrokenPipeError: pass
    def log_message(self, *a): pass
s = HTTPServer(('127.0.0.1', 0), H); print(s.server_address[1], flush=True); s.serve_forever()
`;
  const srv = spawn('python3', ['-I', '-c', server], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const port = await new Promise((res) => srv.stdout.once('data', (d) => res(String(d).trim())));
    const env = { PATH: process.env.PATH, GEMINI_API_KEY: 'k-secret-123', BDA_GEMINI_FETCH: 'TRUE', BDA_GEMINI_PAUSE_SECONDS: '0', BDA_GEMINI_RETRY_SECONDS: '0',
      BDA_GEMINI_TIMEOUT_SECONDS: '1', BDA_GEMINI_API_BASE: `http://127.0.0.1:${port}/v1beta`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', PYTHONDONTWRITEBYTECODE: '1' };
    const r = spawnSync('python3', ['-I', 'scripts/fetch-tts-gemini-063.py', '--sample', join(dir, 'cache')], { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /063 GEMINI NETWORK RETRY 1\/4/);
    assert.match(r.stdout, /063 GEMINI PASS: 15 fetched/);
    assert.ok(!(r.stdout + r.stderr).includes('k-secret-123'));
  } finally {
    srv.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- DEC-079: new server (user `ap` has UID 1001, not 1000) ----
test('063 runners work for any server UID and start every container as that user', () => {
  for (const f of ['run-film-063.sh', 'run-gemini-063.sh', 'run-film-063-candidates.sh', 'run-import-063.sh', 'restore-film-063.sh']) {
    const sh = readFileSync(new URL('./' + f, import.meta.url), 'utf8');
    assert.ok(!/\b1000\b/.test(sh), f + ' still hard-codes UID 1000');
    assert.ok(/uid="\$\(id -u\)"/.test(sh), f + ' must read the real UID');
    const runs = sh.match(/docker run\b[^\n]*/g) ?? [];
    for (const r of runs) assert.ok(r.includes('--user "$uid:$gid"') || r.includes('"${common[@]}"'), `${f}: container not started as the server user: ${r.slice(0, 80)}`);
  }
  const compose = readFileSync(new URL('../compose.render-046.yml', import.meta.url), 'utf8');
  assert.ok(compose.includes('user: "${BDA_MEDIA_UID:-1000}:${BDA_MEDIA_GID:-1000}"'));
});

test('063 restore plan: pinned official sources for the v2g film, brand from Git, no CIRA', async () => {
  const { basePlan, BASE_IDS } = await import('./restore-media-063.mjs');
  const plan = basePlan();
  assert.deepEqual(plan.map((p) => p.id), [...BASE_IDS]);
  for (const p of plan) {
    assert.match(p.sha256, /^[a-f0-9]{64}$/);
    assert.ok(p.url.startsWith('https://'));
    assert.ok(!p.file.startsWith('/') && !p.file.includes('..'));
  }
  assert.ok(!BASE_IDS.includes('V2-VID-CIRA-POLO-RI'), 'v2g no longer uses CIRA (DEC-075)');
  const v2g = JSON.parse(readFileSync(new URL('../docs/film/hurricanes-9min-v2g-shots.json', import.meta.url), 'utf8'));
  const used = new Set(v2g.chapters.flatMap((c) => [...c.shots.map((s) => s.asset), c.breath?.asset]).filter(Boolean));
  for (const id of used) {
    assert.ok(id.startsWith('F063-') || BASE_IDS.includes(id) || id.startsWith('brand-'), id + ' would not be restored');
  }
  const sh = readFileSync(new URL('./restore-film-063.sh', import.meta.url), 'utf8');
  for (const needle of ['BDA_FILM_063_RESTORE=TRUE', 'cmp -s', 'P60-VID-003-hd.mp4', '--network none', 'mv -n']) assert.ok(sh.includes(needle), needle);
});

test('063 restore: a verified file is kept, a wrong download is rejected and leaves nothing behind', async () => {
  const { restoreBase } = await import('./restore-media-063.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'restore063-'));
  try {
    mkdirSync(join(dir, '.private-046', 'stage'), { recursive: true, mode: 0o700 });
    const body = Buffer.from('fake video bytes');
    const sha = createHash('sha256').update(body).digest('hex');
    const plan = [
      { id: 'A', url: 'https://svs.gsfc.nasa.gov/a.mp4', bytes: body.length, sha256: sha, file: 'pilot/.private-v2/A.mp4' },
      { id: 'B', url: 'https://svs.gsfc.nasa.gov/b.mp4', bytes: body.length, sha256: 'f'.repeat(64), file: 'pilot/.private-v2/B.mp4' },
    ];
    const fetchImpl = async () => new Response(body, { status: 200 });
    let r = await restoreBase({ root: dir, plan, fetchImpl });
    assert.deepEqual(r.map((x) => x.status), ['staged', 'failed']);
    assert.ok(existsSync(join(dir, '.private-046/stage/pilot/.private-v2/A.mp4')));
    assert.ok(!existsSync(join(dir, '.private-046/stage/pilot/.private-v2/B.mp4')) && !existsSync(join(dir, '.private-046/stage/pilot/.private-v2/B.mp4.part')));
    r = await restoreBase({ root: dir, plan: [plan[0]], fetchImpl: async () => { throw new Error('must not download again'); } });
    assert.deepEqual(r.map((x) => x.status), ['kept']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- DEC-083: long-film masters up to 1.5 GiB (the approved v2g film is 689 MiB) ----
test('063 import: long-film limit 1.5 GiB in runner, DB registration and worker; storage hard bound 2 GiB', async () => {
  const sh = readFileSync(new URL('./run-import-063.sh', import.meta.url), 'utf8');
  assert.ok(sh.includes('[ "$size" -le $((1536 * 1024 * 1024)) ]'), 'runner admits films up to 1536 MiB');
  assert.ok(!/512 \* 1024 \* 1024/.test(sh), 'old 512 MiB limit removed');
  const film = readFileSync(new URL('../packages/db/src/film-063.ts', import.meta.url), 'utf8');
  assert.match(film, /FILM_063_MAX_BYTES = 1536 \* 1024 \*\* 2/);
  const policy = readFileSync(new URL('../packages/storage/src/policy.ts', import.meta.url), 'utf8');
  assert.match(policy, /MAX_SINGLE_WRITE_BYTES = 2 \* 1024 \*\* 3/);
  const worker = readFileSync(new URL('../apps/worker/src/import-063.ts', import.meta.url), 'utf8');
  assert.match(worker, /maxBytes: FILM_063_MAX_BYTES/);
  assert.ok(689 * 1024 ** 2 <= 1536 * 1024 ** 2, 'the approved v2g master fits');
});
