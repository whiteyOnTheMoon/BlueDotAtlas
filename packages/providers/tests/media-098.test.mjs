// Roadmap 098: common media provider interface. Synthetic adapters and an injected fetch;
// nothing leaves the machine.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { parseAssetLicenseInput, parseMediaAssetInput } from '@bluedotatlas/core/media-assets';
import {
  assetInputFrom,
  downloadToSink,
  fetchProviderJson,
  licenseProposalFrom,
  MediaProviderError,
  MediaRegistry,
  validateQuery,
} from '../dist/media/index.js';

const KEY = 'SYNTHETIC-media-key-098';
const bytes = new TextEncoder().encode('synthetic image bytes 098');

/** Fake fetch: routes by URL; records requests (to check hosts and keys). */
function fakeFetch(routes) {
  const seen = [];
  const impl = async (url, init) => {
    seen.push({ url, headers: init.headers });
    const route = routes[url];
    if (!route) throw new TypeError('fetch failed');
    if (route === 'hang') {
      return new Promise((_, reject) =>
        init.signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    }
    return route();
  };
  return { impl, seen };
}
const json = (body, status = 200, headers = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function adapter(id, over = {}) {
  const host = id + '.example.org';
  const item = (n, kind = 'image') => ({
    provider: id,
    providerAssetId: id + '-' + n,
    kind,
    title: `Synthetic ${id} ${n}`,
    description: null,
    creator: 'Synthetic Creator',
    originUrl: `https://${host}/item/${n}`,
    publishedAt: null,
    width: 1920,
    height: 1080,
    durationMs: kind === 'video' ? 5000 : null,
    preview: { url: `https://${host}/thumb/${n}.jpg`, width: 320, height: 180 },
    tags: ['storm'],
  });
  return {
    id,
    name: 'Synthetic ' + id,
    kinds: ['image', 'video'],
    optional: false,
    hosts: [host],
    keyVariable: null,
    termsUrl: `https://${host}/terms`,
    termsSummary: 'Synthetic terms.',
    termsCheckedOn: '2026-12-13',
    async search(q, ctx) {
      const data = await fetchProviderJson(id, `https://${host}/search?q=${encodeURIComponent(q.text)}`, ctx, { hosts: [host] });
      return { provider: id, candidates: data.items.map((n) => item(n, q.kinds.includes('image') ? 'image' : 'video')), page: q.page, perPage: q.perPage, total: data.items.length, hasMore: false };
    },
    async details(pid) {
      const n = pid.split('-').pop();
      return {
        ...item(n),
        renditions: [{ id: 'orig', url: `https://${host}/file/${n}.jpg`, mimeType: 'image/jpeg', width: 1920, height: 1080, sizeBytes: bytes.length, durationMs: null }],
        license: { licenseKind: 'cc_by', licenseName: 'CC BY', licenseVersion: '4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true, attribution: 'Synthetic Creator / CC BY 4.0', notes: ['check third-party material'], evidenceUrl: `https://${host}/item/${n}` },
      };
    },
    ...over,
  };
}

test('098 registry: status per provider from configuration; keys never listed', () => {
  const registry = new MediaRegistry(
    [adapter('alpha'), adapter('beta'), adapter('gamma', { optional: true, keyVariable: 'BDA_MEDIA_GAMMA_KEY' })],
    { env: { BDA_MEDIA_PROVIDERS_DISABLED: 'beta' } },
  );
  assert.deepEqual(registry.list().map((p) => [p.id, p.status]), [['alpha', 'enabled'], ['beta', 'disabled'], ['gamma', 'not_configured']]);
  assert.deepEqual(registry.enabled(), ['alpha']);
  const withKey = new MediaRegistry([adapter('gamma', { keyVariable: 'BDA_MEDIA_GAMMA_KEY' })], { env: { BDA_MEDIA_GAMMA_KEY: KEY } });
  assert.equal(withKey.status('gamma'), 'enabled');
  assert.ok(!JSON.stringify(withKey.list()).includes(KEY));
  assert.throws(() => new MediaRegistry([adapter('Bad Id')]), /Invalid media provider id/);
  assert.throws(() => new MediaRegistry([adapter('alpha', { keyVariable: 'PIXABAY_KEY' })]), /BDA_MEDIA_/);
  assert.throws(() => new MediaRegistry([adapter('alpha'), adapter('alpha')]), /Duplicate/);
});

test('098 a switched-off, unconfigured or broken provider does not affect the others (gallery unchanged)', async () => {
  const { impl } = fakeFetch({
    'https://alpha.example.org/search?q=storm': json({ items: [1, 2, 3] }),
    'https://beta.example.org/search?q=storm': json({ items: [7, 8] }),
    'https://delta.example.org/search?q=storm': json({ error: 'down' }, 500),
  });
  const adapters = [adapter('alpha'), adapter('beta'), adapter('gamma', { keyVariable: 'BDA_MEDIA_GAMMA_KEY' }), adapter('delta'), adapter('omega', { search: async () => { throw new Error('adapter bug with ' + KEY); } })];
  // The "gallery": one call, the same code whatever is switched on.
  const gallery = (env) => new MediaRegistry(adapters, { env, fetchImpl: impl }).searchAll({ text: 'storm', kinds: ['image'] });

  const all = await gallery({});
  assert.deepEqual(all.candidates.map((c) => c.providerAssetId), ['alpha-1', 'beta-7', 'alpha-2', 'beta-8', 'alpha-3']);
  assert.deepEqual(all.providers.map((p) => [p.provider, p.status]), [['alpha', 'ok'], ['beta', 'ok'], ['gamma', 'not_configured'], ['delta', 'error'], ['omega', 'error']]);
  assert.equal(all.providers[3].error.code, 'http_error');
  assert.equal(all.providers[3].error.transient, true);
  assert.equal(all.providers[4].error.code, 'unexpected_response');
  assert.ok(!JSON.stringify(all).includes(KEY), 'adapter errors are not echoed');

  const withoutBeta = await gallery({ BDA_MEDIA_PROVIDERS_DISABLED: 'beta,delta' });
  assert.deepEqual(withoutBeta.candidates.map((c) => c.providerAssetId), ['alpha-1', 'alpha-2', 'alpha-3']);
  assert.equal(withoutBeta.providers.find((p) => p.provider === 'beta').status, 'disabled');

  const none = await gallery({ BDA_MEDIA_PROVIDERS_DISABLED: 'alpha,beta,delta,omega' });
  assert.deepEqual(none.candidates, []);

  const registry = new MediaRegistry(adapters, { env: { BDA_MEDIA_PROVIDERS_DISABLED: 'beta' }, fetchImpl: impl });
  await assert.rejects(registry.search('beta', { text: 'storm' }), (e) => e instanceof MediaProviderError && e.code === 'disabled');
  await assert.rejects(registry.details('gamma', 'gamma-1'), (e) => e.code === 'not_configured');
  await assert.rejects(registry.search('alpha', { text: 'storm', kinds: ['audio'] }), (e) => e.code === 'unsupported');
  await assert.rejects(registry.quota('alpha'), (e) => e.code === 'unsupported');
});

test('098 search results are filtered to the provider and the requested kinds', async () => {
  const sneaky = adapter('alpha', {
    search: async (q) => ({ provider: 'alpha', page: 1, perPage: 24, total: 2, hasMore: false, candidates: [
      { ...(await adapter('alpha').details('alpha-1')), kind: 'video' },
      { ...(await adapter('beta').details('beta-1')) },
      { ...(await adapter('alpha').details('alpha-2')) },
    ] }),
  });
  const page = await new MediaRegistry([sneaky], { env: {} }).search('alpha', { text: 'storm', kinds: ['image'] });
  assert.deepEqual(page.candidates.map((c) => c.providerAssetId), ['alpha-2']);
});

test('098 queries are validated before any request', () => {
  for (const bad of [{ text: 'x' }, { text: 'a'.repeat(201) }, { text: 'storm', page: 0 }, { text: 'storm', perPage: 51 }, { text: 'storm', kinds: [] }, { text: 'storm', kinds: ['poster'] }, { text: 'storm', minWidth: -1 }]) {
    assert.throws(() => validateQuery('alpha', bad), (e) => e.code === 'invalid_query', JSON.stringify(bad));
  }
  assert.deepEqual(validateQuery('alpha', { text: '  hurricane   eye ' }), { text: 'hurricane eye', kinds: ['image', 'video', 'audio', 'graphic'], page: 1, perPage: 24, orientation: 'landscape', minWidth: 0 });
});

test('098 download: bounded stream with SHA-256, host allowlist also for redirects, typed HTTP errors', async () => {
  const ctx = (impl, timeoutMs = 2000) => ({ fetchImpl: impl, key: null, timeoutMs, userAgent: 'test' });
  const hosts = ['alpha.example.org', 'cdn.alpha.example.org'];
  const { impl, seen } = fakeFetch({
    'https://alpha.example.org/file/1.jpg': () => new Response(null, { status: 302, headers: { location: 'https://cdn.alpha.example.org/1.jpg' } }),
    'https://cdn.alpha.example.org/1.jpg': () => new Response(bytes, { headers: { 'content-type': 'image/jpeg; charset=binary' } }),
    'https://alpha.example.org/file/evil.jpg': () => new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
    'https://alpha.example.org/file/big.jpg': () => new Response(new Uint8Array(100), { headers: { 'content-length': '100' } }),
    'https://alpha.example.org/file/limited': () => new Response('', { status: 429, headers: { 'retry-after': '30' } }),
    'https://alpha.example.org/file/denied': () => new Response('', { status: 401 }),
    'https://alpha.example.org/file/gone': () => new Response('', { status: 404 }),
    'https://alpha.example.org/file/empty': () => new Response(new Uint8Array(0)),
    'https://alpha.example.org/file/slow': 'hang',
    'https://alpha.example.org/bad.json': () => new Response('not json'),
  });
  const chunks = [];
  const result = await downloadToSink('alpha', 'orig', 'https://alpha.example.org/file/1.jpg', (c) => { chunks.push(c); }, ctx(impl), { hosts });
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(result.sizeBytes, bytes.length);
  assert.equal(result.mimeType, 'image/jpeg');
  assert.equal(result.url, 'https://cdn.alpha.example.org/1.jpg');
  assert.equal(Buffer.concat(chunks).toString(), 'synthetic image bytes 098');
  const code = async (path, extra = {}) => {
    try {
      await downloadToSink('alpha', 'orig', 'https://alpha.example.org/file/' + path, () => {}, ctx(impl, extra.timeoutMs), { hosts, maxBytes: 50 });
    } catch (e) {
      assert.ok(e instanceof MediaProviderError);
      return [e.code, e.status, e.retryAfterSeconds];
    }
    return 'ok';
  };
  assert.deepEqual(await code('evil.jpg'), ['host_refused', undefined, undefined]);
  assert.ok(!seen.some((s) => s.url.includes('evil.example')), 'never contacted');
  assert.deepEqual(await code('big.jpg'), ['too_large', undefined, undefined]);
  assert.deepEqual(await code('limited'), ['rate_limited', 429, 30]);
  assert.deepEqual(await code('denied'), ['unauthorized', 401, undefined]);
  assert.deepEqual(await code('gone'), ['not_found', 404, undefined]);
  assert.deepEqual(await code('empty'), ['unexpected_response', undefined, undefined]);
  assert.deepEqual(await code('slow', { timeoutMs: 50 }), ['timeout', undefined, undefined]);
  assert.deepEqual(await code('missing'), ['unreachable', undefined, undefined]);
  for (const url of ['http://alpha.example.org/x', 'https://user:pw@alpha.example.org/x', 'https://alpha.example.org:8443/x', 'https://other.example.org/x']) {
    await assert.rejects(downloadToSink('alpha', 'orig', url, () => {}, ctx(impl), { hosts }), (e) => e.code === 'host_refused', url);
  }
  await assert.rejects(fetchProviderJson('alpha', 'https://alpha.example.org/bad.json', ctx(impl), { hosts }), (e) => e.code === 'unexpected_response');
});

test('098 registry download uses the rendition from details on the provider hosts', async () => {
  const { impl } = fakeFetch({ 'https://alpha.example.org/file/5.jpg': () => new Response(bytes) });
  const registry = new MediaRegistry([adapter('alpha')], { env: {}, fetchImpl: impl });
  const r = await registry.download('alpha', 'alpha-5', 'orig', () => {});
  assert.equal(r.sizeBytes, bytes.length);
  await assert.rejects(registry.download('alpha', 'alpha-5', 'huge', () => {}), (e) => e.code === 'not_found');
  const license = await registry.licenseInfo('alpha', 'alpha-5');
  assert.equal(license.licenseKind, 'cc_by');
  assert.equal((await registry.preview('alpha', 'alpha-5')).url, 'https://alpha.example.org/thumb/5.jpg');
});

test('098 provider items become 097 records; the license is always an unreviewed proposal', async () => {
  const details = await adapter('alpha').details('alpha-9');
  const asset = parseMediaAssetInput(assetInputFrom(details, { mimeType: 'image/jpeg', sizeBytes: 1234 }));
  assert.equal(asset.provider, 'alpha');
  assert.equal(asset.fileSha256, null);
  assert.equal(asset.durationMs, null);
  assert.equal(asset.mimeType, 'image/jpeg');
  // A wrong MIME family from a provider is dropped rather than stored.
  assert.equal(assetInputFrom(details, { mimeType: 'video/mp4', sizeBytes: null }).mimeType, null);
  const proposal = parseAssetLicenseInput(licenseProposalFrom('alpha', details.license));
  assert.equal(proposal.status, 'unreviewed');
  assert.deepEqual(proposal.usageContexts, []);
  assert.equal(proposal.licenseKind, 'cc_by');
  assert.match(proposal.reason, /not yet reviewed\. Notes: check third-party material/);
});

test('098 errors are safe to show: fixed messages, no key, serialisable', () => {
  const e = new MediaProviderError('alpha', 'rate_limited', { status: 429, retryAfterSeconds: 10 });
  assert.deepEqual(e.toJSON(), { provider: 'alpha', code: 'rate_limited', message: 'The provider asks to slow down; try again later.', status: 429, retryAfterSeconds: 10, transient: true });
  assert.equal(new MediaProviderError('alpha', 'unauthorized').transient, false);
});
