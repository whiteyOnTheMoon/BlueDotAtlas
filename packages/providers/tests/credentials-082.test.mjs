import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  apiProviderFor,
  nasaApiProvider,
  resolveCredential,
  testApiCredential,
} from '../dist/credentials/index.js';

// Synthetic key values, built at runtime; never a real key.
const KEY = ['synthetic', 'key', '082', 'value'].join('-');
const clock = () => { let t = 1_765_600_000_000; return () => (t += 120); };

function provider(status, headers = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('{}', { status, headers });
  };
  return { calls, fetchImpl };
}

test('082: keys are read only from BDA_SOURCE_ references on the server', () => {
  const env = { BDA_SOURCE_NASA_API_KEY: '  ' + KEY + ' ', DATABASE_URL: 'postgres://secret', BDA_SOURCE_EMPTY: '  ' };
  assert.equal(resolveCredential('BDA_SOURCE_NASA_API_KEY', env), KEY);
  assert.equal(resolveCredential('DATABASE_URL', env), null, 'other server secrets are never readable');
  assert.equal(resolveCredential('BDA_SOURCE_EMPTY', env), null);
  assert.equal(resolveCredential('BDA_SOURCE_UNSET', env), null);
  assert.equal(resolveCredential('bda_source_nasa_api_key', env), null);
  assert.equal(resolveCredential(null, env), null);
});

test('082: only vetted provider hosts over https get a provider', () => {
  assert.equal(apiProviderFor('https://api.nasa.gov/'), nasaApiProvider);
  assert.equal(apiProviderFor('https://api.nasa.gov/DONKI/FLR'), nasaApiProvider);
  for (const url of ['http://api.nasa.gov/', 'https://api.nasa.gov:8443/', 'https://api.nasa.gov.evil.example/', 'https://evil.example/?h=api.nasa.gov', 'https://u:p@api.nasa.gov/', 'nonsense']) {
    assert.equal(apiProviderFor(url), null, url);
  }
});

test('082: a valid key is recognised with quota and duration; the key never appears in the result', async () => {
  const { calls, fetchImpl } = provider(200, { 'X-RateLimit-Remaining': '28', 'X-RateLimit-Limit': '30' });
  const r = await testApiCredential(nasaApiProvider, KEY, { fetchImpl, now: clock() });
  assert.deepEqual(r, {
    provider: 'nasa-api',
    checkedAt: r.checkedAt,
    status: 'valid',
    durationMs: 120,
    httpStatus: 200,
    quota: { remaining: 28, limit: 30 },
  });
  assert.equal(calls.length, 1);
  const sent = new URL(calls[0].url);
  assert.equal(sent.origin + sent.pathname, 'https://api.nasa.gov/planetary/apod');
  assert.equal(sent.searchParams.get('api_key'), KEY, 'the key goes only to the vetted endpoint');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test('082: an invalid key, a used-up quota and other answers are told apart', async () => {
  for (const [status, expected] of [[403, 'invalid'], [401, 'invalid'], [429, 'rate_limited'], [500, 'unexpected_response'], [302, 'unexpected_response']]) {
    const r = await testApiCredential(nasaApiProvider, KEY, { fetchImpl: provider(status).fetchImpl });
    assert.equal(r.status, expected, String(status));
    assert.equal(r.httpStatus, status);
    assert.equal(r.quota, null);
    assert.ok(!JSON.stringify(r).includes(KEY));
  }
  // 503 from the service behind the gateway, but the gateway reported the key's quota: valid.
  const upstream = await testApiCredential(nasaApiProvider, KEY, {
    fetchImpl: provider(503, { 'X-RateLimit-Remaining': '9', 'X-RateLimit-Limit': '10' }).fetchImpl,
  });
  assert.equal(upstream.status, 'valid');
  assert.equal(upstream.httpStatus, 503);
  assert.deepEqual(upstream.quota, { remaining: 9, limit: 10 });
  const down = await testApiCredential(nasaApiProvider, KEY, { fetchImpl: async () => { throw new Error('ECONNREFUSED ' + KEY); } });
  assert.equal(down.status, 'unreachable');
  assert.ok(!JSON.stringify(down).includes(KEY), 'error text with the key is not passed on');
});

test('082: a missing key sends nothing to the provider', async () => {
  const { calls, fetchImpl } = provider(200);
  const r = await testApiCredential(nasaApiProvider, null, { fetchImpl });
  assert.equal(r.status, 'missing');
  assert.equal(calls.length, 0);
});
