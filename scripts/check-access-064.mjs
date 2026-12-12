// Roadmap 064: anonymous access test against a real production build (`next start`) and PostgreSQL.
// Every admin page and every /api/v1 route × method is requested without a cookie and with a
// forged cookie; nothing may leak. A real login then proves the gate is not simply "always 401".
// Needs: built web app, migrated DB, CI-only synthetic admin (BDA_ADMIN_EMAIL, BDA_TEST_ADMIN_PASSWORD,
// BDA_ADMIN_PASSWORD_HASH). Never use real credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const repo = new URL('..', import.meta.url).pathname;
const app = join(repo, 'apps/web/src/app');
const port = Number(process.env.BDA_064_PORT ?? 3117);
const url = `http://127.0.0.1:${port}`;
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
if (!email || !password || !process.env.BDA_ADMIN_PASSWORD_HASH) throw new Error('Only CI synthetic credentials allowed');

const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const urlOf = (file) => '/' + relative(app, file).split('/').slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join('/');
const id = '0f0e0d0c-0b0a-4908-8706-050403020100';
const fill = (u) => u.replace('[id]', id).replace('[step]', 'topic');
const files = walk(app);
const adminPages = files.filter((f) => f.endsWith('/page.tsx') && relative(app, f).startsWith('admin/(protected)/')).map((f) => fill(urlOf(f)));
const v1 = files.filter((f) => f.endsWith('/route.ts') && relative(app, f).startsWith('api/v1/')).map((f) => fill(urlOf(f)));
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const forged = { Cookie: '__Host-bda-session=' + 'a'.repeat(43) };

const server = spawn('pnpm', ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: repo, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
let output = '';
server.stdout.on('data', (d) => { output = (output + String(d)).slice(-3000); });
server.stderr.on('data', (d) => { output = (output + String(d)).slice(-3000); });

let checks = 0;
try {
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    if (server.exitCode !== null) throw new Error('Production app failed: ' + output);
    try { ready = (await fetch(url + '/admin/login')).status === 200; } catch { /* starting */ }
    if (!ready) await delay(500);
  }
  assert.ok(ready, 'Production app startup failed: ' + output);

  // Public: start page and login page answer; dev-only preview and unknown paths are 404.
  assert.equal((await fetch(url + '/')).status, 200);
  assert.equal((await fetch(url + '/admin/login')).status, 200);
  assert.equal((await fetch(url + '/preview/admin')).status, 404, 'dev-only preview must not exist in production');
  assert.equal((await fetch(url + '/videos/does-not-exist')).status, 404);
  checks += 4;

  // Admin pages: anonymous and forged cookie never render admin content.
  assert.ok(adminPages.length >= 5);
  for (const page of adminPages) {
    for (const headers of [{}, forged]) {
      const r = await fetch(url + page, { headers, redirect: 'manual' });
      assert.ok([303, 307, 308].includes(r.status), `${page} (${headers.Cookie ? 'forged' : 'no'} cookie): ${r.status}`);
      assert.match(r.headers.get('location') ?? '', /\/admin\/login$/, `${page} redirects to the login`);
      checks++;
    }
  }

  // APIs: every route × method is 401 without a valid session, never cached, no data in the body.
  assert.ok(v1.length >= 15);
  for (const path of [...v1, '/api/admin/session']) {
    for (const method of METHODS) {
      for (const headers of [{}, forged]) {
        const r = await fetch(url + path, { method, headers: { ...headers, origin: url, 'content-type': 'application/json' }, body: ['GET', 'HEAD', 'OPTIONS'].includes(method) ? undefined : '{}', redirect: 'manual' });
        const what = `${method} ${path} (${headers.Cookie ? 'forged' : 'no'} cookie)`;
        assert.equal(r.status, 401, `${what}: ${r.status}`);
        assert.match(r.headers.get('cache-control') ?? '', /no-store/, `${what}: must not be cacheable`);
        if (method !== 'HEAD') assert.doesNotMatch(await r.text(), /"items"|"storage_key"|"sha256"|"title"/, `${what}: leaks data`);
        checks++;
      }
    }
  }

  // Positive control: with a real (synthetic) admin session the same gate lets requests through.
  const login = await fetch(url + '/api/auth/login', {
    method: 'POST', redirect: 'manual', headers: { origin: url, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }),
  });
  assert.equal(login.status, 303);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  assert.equal((await fetch(url + '/api/v1/projects', { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await fetch(url + '/admin', { headers: { Cookie: cookie }, redirect: 'manual' })).status, 200);
  const file = await fetch(url + `/api/v1/videos/${id}/file`, { headers: { Cookie: cookie } });
  assert.ok([403, 404].includes(file.status), 'authenticated: no such video (or preview disabled), but not 401');
  await fetch(url + '/api/auth/logout', { method: 'POST', redirect: 'manual', headers: { Cookie: cookie, origin: url } });
  assert.equal((await fetch(url + '/api/v1/projects', { headers: { Cookie: cookie } })).status, 401, 'revoked session is denied');
  checks += 5;

  process.stdout.write(`064 ACCESS PASS: ${checks} checks – ${adminPages.length} admin pages and ${v1.length + 1} API routes × ${METHODS.length} methods deny anonymous and forged sessions; login works; logout revokes.\n`);
} finally {
  // pnpm starts next-server as a child: stop the whole process group, not just pnpm.
  try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); }
}
