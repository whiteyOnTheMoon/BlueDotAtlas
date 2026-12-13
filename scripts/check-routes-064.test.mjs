// Roadmap 064: route and access separation – static inventory (runs in `pnpm test`, no DB).
// Every page and API route must be classified here; a new, unclassified route fails the test.
// The runtime counterpart against a real production build is scripts/check-access-064.mjs.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const repo = new URL('..', import.meta.url).pathname;
const app = join(repo, 'apps/web/src/app');
const lib = join(repo, 'apps/web/src/lib');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
/** File path → URL path (route groups like `(protected)` are not part of the URL). */
const urlOf = (file) => '/' + relative(app, file).split('/').slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join('/');

const files = walk(app);
const pages = files.filter((f) => f.endsWith('/page.tsx')).map((f) => ({ file: f, url: urlOf(f).replace(/\/$/, '') || '/' }));
const routes = files.filter((f) => f.endsWith('/route.ts')).map((f) => ({ file: f, url: urlOf(f) }));

// ---- The access contract (064) ----
export const PUBLIC_PAGES = ['/', '/videos/[slug]']; // 066: published videos only
export const LOGIN_PAGE = '/admin/login';
export const DEV_ONLY_PAGES = ['/preview/admin'];
export const PUBLIC_API = ['/api/auth/login', '/api/auth/logout']; // same-origin (CSRF) checked
export const ADMIN_API_SENTINEL = '/api/admin/session';
// 066: read-only media of published videos, looked up through getPublishedVideo only.
export const PUBLIC_MEDIA = ['/videos/[slug]/media', '/videos/[slug]/poster', '/videos/[slug]/subtitles'];

test('064: every page is public, the login page, dev-only, or behind the protected admin layout', () => {
  for (const p of pages) {
    const rel = relative(app, p.file);
    if (PUBLIC_PAGES.includes(p.url) || p.url === LOGIN_PAGE) continue;
    if (DEV_ONLY_PAGES.includes(p.url)) {
      assert.match(readFileSync(p.file, 'utf8'), /NODE_ENV !== 'development'\) notFound\(\)/, `${p.url} must 404 outside next dev`);
      continue;
    }
    assert.ok(rel.startsWith('admin/(protected)/'), `${p.url} (${rel}) is neither public nor protected – classify it in check-routes-064`);
  }
  const layout = readFileSync(join(app, 'admin/(protected)/layout.tsx'), 'utf8');
  assert.match(layout, /if \(!\(await signedInAdmin\(\)\)\) redirect\('\/admin\/login'\)/, 'protected layout verifies the DB session');
  assert.match(layout, /dynamic = 'force-dynamic'/, 'protected pages are never statically cached');
  // Public pages must not read admin data.
  for (const url of PUBLIC_PAGES) {
    const src = readFileSync(pages.find((p) => p.url === url).file, 'utf8');
    assert.doesNotMatch(src, /@bluedotatlas\/db|signedInAdmin|api-v1/, `${url} must not touch admin data`);
  }
});

/** Functions in apps/web/src/lib that verify the admin session before doing anything else. */
function gatedFunctions() {
  const defs = {};
  for (const f of readdirSync(lib).filter((n) => n.endsWith('.ts'))) {
    const src = readFileSync(join(lib, f), 'utf8');
    const re = /^(?:export )?(?:async )?function (\w+)\s*\(/gm;
    const starts = [...src.matchAll(re)];
    starts.forEach((m, i) => { defs[m[1]] = src.slice(m.index, starts[i + 1]?.index ?? src.length); });
  }
  // Body starts at the first `{` that ends a line (type annotations like `Promise<{ id: string }>` don't).
  const firstStatement = (body) => body.slice(body.indexOf('{\n') + 1).trim();
  const gated = new Set();
  // Directly gated: the first statement checks the session (adminGate) – nothing runs before it.
  for (const [name, body] of Object.entries(defs)) {
    if (/^const denied = await adminGate\(\);\s*if \(denied\) return denied;/.test(firstStatement(body))) gated.add(name);
  }
  // Delegating wrappers: `return gatedFn(...)` as the only statement.
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, body] of Object.entries(defs)) {
      const m = /^return (\w+)\([^;]*\);\s*\n}/.exec(firstStatement(body));
      if (!gated.has(name) && m && gated.has(m[1])) { gated.add(name); grew = true; }
    }
  }
  return gated;
}

test('064: every /api/v1 handler (all methods) verifies the admin session first', () => {
  const gated = gatedFunctions();
  for (const name of ['readCollection', 'readDetail', 'methodDenied', 'getVideoFile', 'getProjectVideos', 'patchWizardStepRoute']) {
    assert.ok(gated.has(name), `${name} must start with the admin gate`);
  }
  const v1 = routes.filter((r) => r.url.startsWith('/api/v1/'));
  assert.ok(v1.length >= 15, 'all API v1 routes found');
  for (const r of v1) {
    const src = readFileSync(r.file, 'utf8');
    const exportsFound = [...src.matchAll(/^export const (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) =\s*([\s\S]*?);$/gm)];
    const methods = exportsFound.map((m) => m[1]);
    // Every method is exported so Next.js never answers OPTIONS/405 on its own (without the gate).
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.ok(methods.includes(m), `${r.url}: ${m} not handled explicitly`);
    for (const [, method, value] of exportsFound) {
      if (value.trim() === 'GET') continue; // HEAD = GET
      const called = /^(?:\([^)]*\)\s*=>\s*)?(\w+)/.exec(value.trim().replace(/\s+/g, ' '))[1];
      assert.ok(gated.has(called), `${r.url} ${method} → ${called} does not start with the admin gate`);
    }
    assert.doesNotMatch(src, /export (async )?function/, `${r.url}: handlers live in lib/ so the gate check sees them`);
  }
});

test('064: no other API routes; auth endpoints are same-origin checked; session sentinel answers 401', () => {
  const known = new Set([...PUBLIC_API, ADMIN_API_SENTINEL, ...PUBLIC_MEDIA]);
  for (const r of routes.filter((x) => !x.url.startsWith('/api/v1/'))) assert.ok(known.has(r.url), `${r.url} is unclassified`);
  for (const url of PUBLIC_API) {
    const src = readFileSync(routes.find((r) => r.url === url).file, 'utf8');
    assert.match(src, /sameOrigin\(request\)/, `${url} must reject cross-origin requests`);
  }
  const sentinel = readFileSync(routes.find((r) => r.url === ADMIN_API_SENTINEL).file, 'utf8');
  assert.match(sentinel, /status: valid \? 200 : 401/);
});

test('064: proxy verifies the DB session before any admin page or API renders', () => {
  // Next.js streams pages: a redirect from the protected layout alone arrives only after the admin
  // shell was sent (HTTP 200 + client redirect; found by check-access-064 with a forged cookie).
  const proxy = readFileSync(join(repo, 'apps/web/src/proxy.ts'), 'utf8');
  assert.match(proxy, /matcher: \['\/admin\/:path\*', '\/api\/admin\/:path\*', '\/api\/v1\/:path\*'\]/);
  assert.match(proxy, /valid = await hasAdminSession\(request\.cookies\.get\(COOKIE\)\?\.value\)/);
  assert.match(proxy, /if \(valid\) return NextResponse\.next\(\);/);
  assert.match(proxy, /path\.startsWith\('\/api\/v1\/'\)[\s\S]*status: 401/);
  assert.doesNotMatch(proxy, /runtime\s*[:=]\s*['"]edge['"]/, 'the proxy needs the Node.js runtime for the DB check');
});

test('064: media are never in the public web root; private media only through the gated file API', () => {
  const pub = walk(join(repo, 'apps/web/public')).map((f) => relative(join(repo, 'apps/web/public'), f));
  for (const f of pub) {
    assert.ok(f.startsWith('brand/'), `public/${f}: only brand assets may be public`);
    assert.doesNotMatch(f, /\.(mp4|mov|webm|wav|mp3|m4a)$/i, `public/${f}: no audio/video in the public root`);
  }
  const video = readFileSync(join(lib, 'video-047.ts'), 'utf8');
  assert.match(video, /'Cache-Control': 'private, no-store'|Cache-Control.*private, no-store/, 'file responses are never cached by proxies');
  const compose = readFileSync(join(repo, 'compose.render-046.yml'), 'utf8');
  assert.match(compose, /target: \/bda-media\n\s+read_only: true/, 'web mounts the private media root read-only');
});

test('064 / DEC-082: web runs as the media owner, so the admin player works for any server UID', () => {
  const compose = readFileSync(join(repo, 'compose.yml'), 'utf8');
  const web = compose.slice(compose.indexOf('\n  web:'), compose.indexOf('\n  migrate:'));
  assert.match(web, /user: "\$\{BDA_WEB_UID:-1000\}:\$\{BDA_WEB_GID:-1000\}"/);
  assert.match(web, /\/app\/apps\/web\/\.next\/cache:[^\n]*uid=\$\{BDA_WEB_UID:-1000\},gid=\$\{BDA_WEB_GID:-1000\}/);
  assert.doesNotMatch(web, /uid=1000/);
});

test('064 / DEC-084: the project page links to the player for imported films too', () => {
  const panel = readFileSync(join(repo, 'apps/web/src/components/render-queue-panel.tsx'), 'utf8');
  assert.match(panel, /'\/api\/v1\/projects\/' \+ encodeURIComponent\(projectId\) \+ '\/videos'/);
  assert.match(panel, /setHasVideo\(data\.items\.length > 0\)/);
  assert.match(panel, /\{hasVideo \|\| jobs\.some\(\(job\) => job\.status === 'succeeded'\) \? \(/);
  assert.match(panel, /href=\{'\/admin\/projects\/' \+ projectId \+ '\/video'\}/);
  const preview = readFileSync(join(repo, 'apps/web/src/components/video-preview.tsx'), 'utf8');
  const importKind = readFileSync(join(repo, 'packages/db/src/film-063.ts'), 'utf8').match(/FILM_063_IMPORT_KIND = '([^']+)'/)[1];
  assert.match(preview, new RegExp(importKind + ": '"));
});

test('065: the public start page reads only the public library (no admin or write functions)', () => {
  const page = readFileSync(join(app, 'page.tsx'), 'utf8');
  const imports = [...page.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['../components/site-header', '../lib/public-library', 'next/link']);
  assert.match(page, /export const dynamic = 'force-dynamic'/);
  const lib = readFileSync(join(repo, 'apps/web/src/lib/public-library.ts'), 'utf8');
  assert.deepEqual([...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]), ['@bluedotatlas/db/public']);
  const entry = readFileSync(join(repo, 'packages/db/src/public-entry.ts'), 'utf8');
  const exported = [...entry.matchAll(/^\s+(?:type )?(\w+),?$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(exported, ['PUBLIC_LIBRARY_LIMIT', 'PublicLibraryVideo', 'PublicVideoDetail', 'getPublishedVideo', 'isPublicSlug', 'listPublishedVideos']);
  const service = readFileSync(join(repo, 'packages/db/src/public-library-service.ts'), 'utf8');
  for (const rule of [/eq\(videos\.status, 'published'\)/, /isNotNull\(videos\.slug\)/, /lte\(videos\.publishedAt, sql`now\(\)`\)/, /isNull\(videos\.deletedAt\)/, /eq\(finalArtifact\.rightsStatus, 'cleared'\)/, /isNull\(finalArtifact\.deletedAt\)/, /isNull\(videoProjects\.deletedAt\)/, /eq\(artifacts\.rightsStatus, 'cleared'\)/]) {
    assert.match(service, rule);
  }
  assert.doesNotMatch(service, /\.(insert|update|delete)\(/);
});

test('066: the public video page and its media routes only serve published videos, read-only', () => {
  const page = readFileSync(pages.find((p) => p.url === '/videos/[slug]').file, 'utf8');
  assert.match(page, /if \(lookup\.state === 'missing'\) notFound\(\);/);
  assert.match(page, /export const dynamic = 'force-dynamic'/);
  assert.match(page, /<video[\s\S]*controls[\s\S]*playsInline[\s\S]*poster=/);
  assert.match(page, /'\/brand\/poster-fallback\.svg'/);
  assert.match(page, /<track\s+kind="subtitles"[\s\S]*srcLang=\{video\.language\}/);
  const lib = readFileSync(join(repo, 'apps/web/src/lib/public-video.ts'), 'utf8');
  assert.deepEqual([...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort(), ['./byte-range', './media-storage', '@bluedotatlas/db/public', 'next/server', 'node:stream']);
  assert.match(lib, /const video = await getPublishedVideo\(connection, slug\);/);
  assert.match(lib, /if \(!isPublicSlug\(slug\)\) return \{ state: 'missing' \};/);
  assert.match(lib, /'Cache-Control': 'public, no-cache'/);
  for (const url of PUBLIC_MEDIA) {
    const route = routes.find((r) => r.url === url);
    assert.ok(route, url + ' exists');
    const src = readFileSync(route.file, 'utf8');
    const which = url.split('/').at(-1);
    assert.match(src, new RegExp(`servePublicVideoFile\\(request, params, '${which}'\\)`));
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.match(src, new RegExp(`export const ${m} = publicMethodDenied;`));
    assert.match(src, /export const HEAD = GET;/);
  }
  assert.ok(existsSync(join(repo, 'apps/web/public/brand/poster-fallback.svg')));
});

test('067: publication model – DB rules, server-only service, no web route publishes', () => {
  const sql = readdirSync(join(repo, 'packages/db/drizzle')).filter((f) => f.startsWith('0004_')).map((f) => readFileSync(join(repo, 'packages/db/drizzle', f), 'utf8')).join('');
  for (const rule of ['videos_published_require_slug', 'videos_published_at_only_when_published', 'videos_slug_format', 'videos_language_format', 'videos_description_length', 'thumbnail_artifact_id']) {
    assert.match(sql, new RegExp(rule), rule);
  }
  const service = readFileSync(join(repo, 'packages/db/src/publication-service.ts'), 'utf8');
  assert.match(service, /if \(media\.rights !== 'cleared'\) throw new PublicationRefused\('final_artifact_not_cleared'\)/);
  assert.match(service, /if \(before\.status !== 'ready'\) throw new PublicationRefused\('not_ready'\)/);
  for (const name of ['public-entry.ts', 'api-service.ts']) {
    assert.doesNotMatch(readFileSync(join(repo, 'packages/db/src', name), 'utf8'), /publication-service|publishVideo/, name + ' must not expose publishing');
  }
  for (const f of walk(join(repo, 'apps/web/src'))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /publishVideo|withdrawVideo|markVideoReady|updateVideoMetadata/, relative(repo, f) + ': publishing is not exposed on the web yet (M12)');
  }
});
