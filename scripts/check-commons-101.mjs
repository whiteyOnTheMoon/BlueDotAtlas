// Roadmap 101: Wikimedia Commons in the media search, end to end in real Chrome.
// Live (CI, BDA_101_LIVE=1): the reuse terms page is reachable and still names per-file
// licenses and attribution; a search shows Commons results with a loaded preview from
// thumb.wikimedia.org and the origin link to the file page; a CC BY file's details show the
// credit line (title, author, source, license with link); a file with an unclear or NC/ND
// license is proposed as `unknown`; "Add to library" stores the item UNREVIEWED with the
// credit, blocked in every context. Without BDA_101_LIVE (sandbox without Commons access) an
// outage must be shown as a provider status while the page keeps working. Always: guards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openDatabase } from '../packages/db/dist/index.js';

const repo = new URL('..', import.meta.url).pathname;
const out = resolve(repo, '.tmp-commons-101-qa');
mkdirSync(out, { recursive: true });
const port = 3201;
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
  throw new Error('101 runs only against the disposable bda_test database with synthetic credentials');
}
const live = process.env.BDA_101_LIVE === '1';
const TERMS = 'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en';
const UA = 'BlueDotAtlas-MediaLibrary/0.1 (+https://bluedotatlas.com)';
const checks = [];

// Live checks talk to a public service over the internet. A dropped connection or a 5xx is
// retried twice with a pause (and reported in the PASS lines); a lasting failure still fails.
const notes = [];
async function liveFetch(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status < 500 || attempt === 3) return res;
      notes.push(`${url}: HTTP ${res.status} on attempt ${attempt}`);
    } catch (error) {
      if (attempt === 3) throw error;
      notes.push(`${url}: ${error.cause?.code ?? error.message} on attempt ${attempt}`);
    }
    await delay(attempt * 3000);
  }
}

// 0. The reuse terms the adapter summarises (live only).
if (live) {
  const res = await liveFetch(TERMS, { headers: { 'user-agent': UA } });
  assert.equal(res.status, 200, 'Commons reuse terms page');
  const html = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const phrase of [/attribut/i, /licen[cs]e/i, /author/i, /share.?alike/i, /personality rights|trademark/i]) {
    assert.match(html, phrase, 'terms page mentions ' + phrase);
  }
  checks.push('live: the Commons reuse terms page is reachable and still covers attribution, license, author, share-alike and non-copyright restrictions');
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
  const call = async (method, path, body, extra = {}) => {
    const res = await fetch(origin + path, {
      method,
      headers: { Cookie: cookies, ...(body !== undefined ? { 'content-type': 'application/json', origin } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };

  // 1. Provider listed with its terms.
  await page.getByRole('link', { name: 'Media search' }).click();
  await page.getByRole('heading', { name: 'Media search', level: 1 }).waitFor();
  const commons = page.locator('[data-provider="wikimedia_commons"]');
  await commons.getByText('On', { exact: true }).waitFor();
  assert.equal(await commons.getByRole('link', { name: 'usage terms' }).getAttribute('href'), TERMS);
  assert.match(await commons.innerText(), /Terms checked \d{4}-\d{2}-\d{2}/);
  assert.match(await commons.innerText(), /NC\/ND/);
  await page.locator('[data-provider="nasa_images"]').getByText('On', { exact: true }).waitFor();
  checks.push('Wikimedia Commons is listed as on next to NASA, with its reuse terms, check date and the NC/ND rule');

  // 2. Search (both providers; Commons must not disturb NASA and vice versa).
  await page.getByLabel('Search text').fill('hurricane satellite');
  await page.getByRole('button', { name: 'Search' }).click();
  const outcome = page.locator('[data-outcome]').filter({ hasText: 'Wikimedia Commons' });
  await outcome.waitFor({ timeout: 45_000 });
  let status = await outcome.getAttribute('data-outcome');
  // Live: a passing outage at Commons is retried twice (the adapter itself retries busy
  // search backends once); every retry is reported with the provider's error code.
  for (let attempt = 2; live && status !== 'ok' && attempt <= 3; attempt++) {
    const direct = await call('GET', '/api/v1/media-search?q=hurricane%20satellite&providers=wikimedia_commons');
    notes.push('Commons search attempt ' + (attempt - 1) + ': ' + JSON.stringify(direct.body?.providers?.find((p) => p.provider === 'wikimedia_commons')?.error ?? (await outcome.innerText())));
    await delay((attempt - 1) * 5000);
    const answered = page.waitForResponse((r) => r.url().includes('/api/v1/media-search'), { timeout: 45_000 });
    await page.getByRole('button', { name: 'Search' }).click();
    await answered;
    await outcome.waitFor({ timeout: 45_000 });
    status = await outcome.getAttribute('data-outcome');
  }
  if (status !== 'ok') {
    if (live) {
      // Diagnosis: the API outcome carries the provider's HTTP status (403, 429, 5xx …).
      const direct = await call('GET', '/api/v1/media-search?q=hurricane%20satellite&providers=wikimedia_commons');
      const detail = JSON.stringify(direct.body?.providers?.find((p) => p.provider === 'wikimedia_commons') ?? direct.body);
      assert.fail('live Commons search must succeed in CI: ' + (await outcome.innerText()) + ' | API outcome: ' + detail + ' | retries: ' + notes.join(' / '));
    }
    assert.equal(status, 'error');
    assert.match(await outcome.innerText(), /could not be reached|did not answer|answered with an error|slow down|not on the provider host list/);
    await page.screenshot({ path: resolve(out, 'commons-offline.png'), fullPage: true });
    checks.push('Commons unreachable here: the outage is shown as a provider status and the page keeps working (live run in CI)');
  } else {
    // Pick, via the API, a Commons result that has a preview; log the first results for diagnosis.
    const api = await call('GET', '/api/v1/media-search?q=' + encodeURIComponent('hurricane satellite') + '&providers=wikimedia_commons');
    assert.equal(api.status, 200, api.text.slice(0, 300));
    const sample = api.body.candidates.slice(0, 5).map((c) => ({ id: c.providerAssetId, kind: c.kind, preview: c.preview?.url ?? null }));
    console.log('101 first Commons results:', JSON.stringify(sample));
    const previews = api.body.candidates.filter((c) => c.preview?.url).length;
    assert.ok(previews * 2 >= api.body.candidates.length, `previews for ${previews} of ${api.body.candidates.length} results`);
    const withPreview = api.body.candidates.find((c) => c.preview?.url);
    assert.ok(withPreview, 'at least one Commons result has a preview');
    assert.match(withPreview.preview.url, /^https:\/\/(thumb|upload)\.wikimedia\.org\/[^?]*$/);
    const card = page.locator(`[data-media-provider="wikimedia_commons"][data-media-card="${withPreview.providerAssetId}"]`);
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    const img = card.locator('img.media-thumb');
    await img.waitFor({ state: 'attached' });
    console.log('101 card markup:', (await card.innerHTML()).slice(0, 600));
    await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 30_000 });
    assert.equal(await img.getAttribute('referrerpolicy'), 'no-referrer');
    assert.match(await img.getAttribute('src'), /^https:\/\/(thumb|upload)\.wikimedia\.org\//);
    assert.match(await card.getByRole('link', { name: 'commons.wikimedia.org' }).getAttribute('href'), /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    checks.push('live Commons search shows results with a loaded preview (thumb/upload.wikimedia.org, no referrer, no tracking parameters) and the origin link to the file page');

    // 3. A CC BY (or CC BY-SA) file: credit line in the details, import as unreviewed.
    // Several queries: satellite imagery is mostly public domain, photos by volunteers are often
    // CC BY(-SA). Commons' ranking changes, so the photo topics are broad and plentiful.
    let cc = null;
    const kinds = {};
    const candidates = [];
    for (const q of [
      'hurricane satellite',
      'hurricane damage photo',
      'storm surge flooding photo',
      'flooded street',
      'storm damage house',
      'fallen tree after storm',
      'flood water village',
    ]) {
      const found = await call('GET', '/api/v1/media-search?q=' + encodeURIComponent(q) + '&providers=wikimedia_commons&kinds=image');
      assert.equal(found.status, 200);
      candidates.push(...found.body.candidates.slice(0, 10));
    }
    for (const c of candidates) {
      if (cc && Object.values(kinds).reduce((a, b) => a + b, 0) >= 12) break;
      const d = await call('GET', `/api/v1/media-search/wikimedia_commons/${c.providerAssetId}`);
      assert.equal(d.status, 200, 'details ' + c.providerAssetId);
      const l = d.body.details?.license ?? d.body.license;
      kinds[l.licenseKind] = (kinds[l.licenseKind] ?? 0) + 1;
      if (l.licenseName && /^(cc_by|cc_by_sa|unknown)$/.test(l.licenseKind) && /\bNC\b|\bND\b/.test(l.licenseName)) {
        assert.equal(l.licenseKind, 'unknown', 'NC/ND files are proposed as unknown');
      }
      if (!cc && (l.licenseKind === 'cc_by' || l.licenseKind === 'cc_by_sa')) cc = { id: c.providerAssetId, license: l };
    }
    checks.push('license kinds proposed for the first live results: ' + JSON.stringify(kinds));
    if (cc) {
      const { license } = cc;
      assert.equal(license.attributionRequired, true);
      assert.match(license.attribution, /^“.+” by .+, via Wikimedia Commons, CC BY(-SA)? [\d.]+/);
      assert.match(license.licenseUrl ?? '', /^https:\/\/creativecommons\.org\/licenses\//);
      assert.match(license.evidenceUrl, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      // UI: details show the credit; import keeps it, unreviewed and blocked.
      const uiCard = page.locator(`[data-media-provider="wikimedia_commons"][data-media-card="${cc.id}"]`);
      if (await uiCard.count()) {
        await uiCard.getByRole('button', { name: /^Details: / }).click();
      } else {
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      const imported = await call('POST', '/api/v1/media-assets/import', { provider: 'wikimedia_commons', providerAssetId: cc.id });
      assert.equal(imported.status, 201, imported.text);
      const lib = await call('GET', '/api/v1/media-assets?provider=wikimedia_commons');
      const asset = lib.body.assets.find((a) => a.providerAssetId === cc.id);
      assert.ok(asset, 'stored');
      assert.equal(asset.license.status, 'unreviewed');
      assert.equal(asset.license.attribution, license.attribution);
      assert.ok(Object.values(asset.rights).every((g) => !g.usable && g.status === 'unreviewed'));
      assert.ok(Object.values(asset.rights).every((g) => g.credit === license.attribution));
      if (await uiCard.count()) {
        const details = page.locator(`[data-media-details="${cc.id}"]`);
        await details.waitFor({ timeout: 30_000 });
        assert.ok((await details.innerText()).includes('credit: ' + license.attribution));
      }
      const again = await call('POST', '/api/v1/media-assets/import', { provider: 'wikimedia_commons', providerAssetId: cc.id });
      assert.equal(again.status, 409);
      checks.push(`CC file ${cc.id}: credit “${license.attribution.slice(0, 120)}…”; imported unreviewed with that credit, blocked in all 6 contexts; second import 409`);
    } else {
      assert.ok(!live, 'live run must find a CC BY or CC BY-SA file to check the credit line: ' + JSON.stringify(kinds));
    }
    await page.screenshot({ path: resolve(out, 'commons-live.png'), fullPage: true });
  }

  // 4. Guards.
  assert.equal((await call('GET', '/api/v1/media-search/wikimedia_commons/File%3AFoo.jpg')).status, 400);
  assert.equal((await call('GET', '/api/v1/media-search/wikimedia_commons/..%2Fetc')).status, 400);
  assert.equal((await fetch(origin + '/api/v1/media-search/wikimedia_commons/1')).status, 401);
  assert.equal((await call('POST', '/api/v1/media-assets/import', { provider: 'wikimedia_commons', providerAssetId: '1', extra: 1 })).status, 400);
  checks.push('file titles and path tricks as ids 400, anonymous 401, extra import fields 400');

  if (notes.length) checks.push('live retries needed: ' + notes.join(' / '));
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ result: 'PASS', live, checks }, null, 2) + '\n');
  console.log('101 Wikimedia Commons PASS:\n- ' + checks.join('\n- '));
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
  await conn.pool.end();
}
