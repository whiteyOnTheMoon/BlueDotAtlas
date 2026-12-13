import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  assertPublicHost,
  checkFeedUrl,
  FeedError,
  fetchCustomFeed,
  isPublicAddress,
  safeFeedFetch,
} from '../dist/rss/index.js';

const rss = readFileSync(new URL('./fixtures/rss2.xml', import.meta.url), 'utf8');
const publicDns = async () => [{ address: '93.184.215.14' }];
const feedError = (code) => (e) => e instanceof FeedError && e.code === code;

test('081: private, reserved and special addresses are not public (IPv4, IPv6, mapped)', () => {
  for (const ip of [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '127.255.255.254', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.10', '192.168.1.1', '198.18.0.1',
    '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:169.254.169.254',
    '64:ff9b::7f00:1', '2001:db8::1', '2001::1', '2002:7f00:1::1', '100::1', 'not-an-ip',
  ]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
});

test('081: static URL rules refuse schemes, credentials, ports, internal names and private literals', () => {
  const refused = {
    'ftp://example.org/feed': 'scheme',
    'file:///etc/passwd': 'scheme',
    'javascript:alert(1)': 'scheme',
    'https://user:pw@example.org/feed': 'credentials',
    'https://example.org:8080/feed': 'port',
    'http://localhost/feed': 'internal_host',
    'http://intranet/feed': 'internal_host',
    'http://db.internal/feed': 'internal_host',
    'http://printer.local/feed': 'internal_host',
    'http://router.home.arpa/feed': 'internal_host',
    'http://127.0.0.1/feed': 'private_address',
    'http://2130706433/feed': 'private_address',
    'http://0x7f.0.0.1/feed': 'private_address',
    'http://017700000001/feed': 'private_address',
    'http://[::1]/feed': 'private_address',
    'http://[::ffff:169.254.169.254]/latest/meta-data': 'private_address',
    'http://169.254.169.254/latest/meta-data': 'private_address',
    'not a url': 'invalid',
  };
  for (const [url, problem] of Object.entries(refused)) {
    assert.deepEqual(checkFeedUrl(url), { ok: false, problem }, url);
  }
  for (const url of ['https://example.org/feed.xml', 'http://example.org:80/rss', 'https://8.8.8.8/feed']) {
    assert.equal(checkFeedUrl(url).ok, true, url);
  }
});

test('081: names resolving to any private address are refused; unresolvable names are a network error', async () => {
  const url = new URL('https://feeds.example.org/rss');
  await assertPublicHost(url, publicDns);
  await assert.rejects(assertPublicHost(url, async () => [{ address: '93.184.215.14' }, { address: '10.0.0.5' }]), feedError('private_address'));
  await assert.rejects(assertPublicHost(url, async () => [{ address: '::1' }]), feedError('private_address'));
  await assert.rejects(assertPublicHost(url, async () => { throw new Error('ENOTFOUND'); }), feedError('network_error'));
  await assert.rejects(assertPublicHost(url, async () => []), feedError('network_error'));
  await assert.rejects(assertPublicHost(new URL('http://localhost/feed'), publicDns), feedError('url_refused'));
  await assert.rejects(assertPublicHost(new URL('http://127.0.0.1/feed'), publicDns), feedError('private_address'));
});

test('081: every redirect hop is checked; a redirect to an internal target is refused before it is requested', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(String(url));
    return new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data/' } });
  };
  await assert.rejects(fetchCustomFeed('http://feeds.example.org/rss', { fetchImpl, resolve: publicDns }), feedError('private_address'));
  assert.deepEqual(requested, ['http://feeds.example.org/rss']);

  const toInternalName = async () => new Response(null, { status: 301, headers: { Location: 'https://feeds.example.org/next' } });
  const dns = async (host) => (host === 'feeds.example.org' ? [{ address: '93.184.215.14' }] : [{ address: '192.168.0.10' }]);
  await assert.rejects(
    fetchCustomFeed('https://start.example.org/rss', { fetchImpl: toInternalName, resolve: async (h) => (h === 'start.example.org' ? publicDns() : dns('x')) }),
    feedError('private_address'),
  );
});

test('081: unsuitable content is refused (HTML page, oversized, slow) and a good feed is read', async () => {
  const html = async () => new Response('<!doctype html><title>x</title>', { headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(fetchCustomFeed('https://example.org/page', { fetchImpl: html, resolve: publicDns }), feedError('unsupported_content'));
  const big = async () => new Response('x', { headers: { 'Content-Type': 'application/rss+xml', 'Content-Length': String(6 * 1024 * 1024) } });
  await assert.rejects(fetchCustomFeed('https://example.org/big', { fetchImpl: big, resolve: publicDns }), feedError('too_large'));
  const slow = (_u, init) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(fetchCustomFeed('https://example.org/slow', { fetchImpl: slow, resolve: publicDns, timeoutMs: 50 }), feedError('timeout'));
  const ok = async () => new Response(rss, { headers: { 'Content-Type': 'application/rss+xml' } });
  const result = await fetchCustomFeed('https://example.org/rss', { fetchImpl: ok, resolve: publicDns });
  assert.equal(result.status, 'ok');
  assert.ok(result.feed.entries.length >= 1);
});

test('081: the real socket refuses loopback even if the address check were bypassed (DNS rebinding)', async () => {
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'application/rss+xml'); res.end(rss); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    // literal loopback IP
    await assert.rejects(safeFeedFetch('http://127.0.0.1:' + port + '/'), (e) => e.code === 'EPRIVATEADDRESS');
    // a name that resolves to loopback at connect time
    await assert.rejects(safeFeedFetch('http://localhost:' + port + '/'), (e) => {
      for (let c = e; c; c = c.cause) if (c.code === 'EPRIVATEADDRESS') return true;
      return false;
    });
    // through fetchFeed the code is private_address, even with a resolver that lies (rebinding)
    await assert.rejects(
      fetchCustomFeed('http://rebind.example.org/', { resolve: publicDns, fetchImpl: (u, i) => safeFeedFetch(String(u).replace('rebind.example.org', 'localhost:' + port), i) }),
      feedError('private_address'),
    );
  } finally {
    server.close();
  }
});
