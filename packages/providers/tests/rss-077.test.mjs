import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import {
  canonicalUrl,
  decodeFeedBytes,
  FeedError,
  fetchFeed,
  newEntries,
  parseFeed,
  parseFeedDate,
} from '../dist/rss/index.js';

const fixture = (name) => readFileSync(new URL('./fixtures/' + name, import.meta.url));
const code = (c) => (e) => e instanceof FeedError && e.code === c;

test('077: RSS 2.0 entries are normalised (canonical URL, UTC date, plain text, dedupe)', () => {
  const feed = parseFeed(fixture('rss2.xml').toString('utf8'), 'https://news.example.org/feed.xml');
  assert.equal(feed.format, 'rss2');
  assert.equal(feed.title, 'Synthetic Ocean Desk');
  assert.equal(feed.siteUrl, 'https://news.example.org/');
  assert.equal(feed.entries.length, 4, 'duplicate guid and the link-less item are not entries');
  assert.deepEqual(feed.skipped, [{ reason: 'no_link', index: 3 }]);
  const [heat, season, permalink, nozone] = feed.entries;
  assert.equal(heat.url, 'https://news.example.org/articles/heatwave?id=7');
  assert.equal(heat.title, 'Marine heatwave & coral bleaching');
  assert.equal(heat.summary, 'Sea surface temperatures rose by 1.2 °C.');
  assert.equal(heat.publishedAt, '2026-12-11T14:30:00.000Z');
  assert.equal(heat.author, 'Synthetic Reporter');
  assert.equal(heat.guid, 'ocean-desk-0007');
  assert.equal(season.url, 'https://news.example.org/articles/season-summary', 'relative link resolved');
  assert.equal(season.publishedAt, '2026-12-10T16:00:00.000Z');
  assert.equal(season.summary, 'Eleven named storms.');
  assert.equal(permalink.url, 'https://news.example.org/articles/permalink-only', 'permalink guid used as link');
  assert.equal(permalink.publishedAt, '2026-12-10T08:00:00.000Z');
  assert.equal(nozone.dateAssumedUtc, true);
  assert.equal(new Set(feed.entries.map((e) => e.dedupeKey)).size, 4);
  for (const e of feed.entries) assert.match(e.dedupeKey, /^[0-9a-f]{64}$/);
});

test('077: Atom 1.0 with xml:base, alternate links, updated/published', () => {
  const feed = parseFeed(fixture('atom.xml').toString('utf8'), 'https://science.example.org/feeds/atom.xml');
  assert.equal(feed.format, 'atom');
  assert.equal(feed.siteUrl, 'https://science.example.org/');
  const [glacier, aerosols] = feed.entries;
  assert.equal(glacier.url, 'https://science.example.org/stories/glacier');
  assert.equal(glacier.title, 'Glacier retreat measured');
  assert.equal(glacier.publishedAt, '2026-12-12T06:15:00.000Z');
  assert.equal(glacier.updatedAt, '2026-12-12T09:00:00.000Z');
  assert.equal(glacier.author, 'Synthetic Glaciologist');
  assert.equal(glacier.summary, 'Ice loss doubled.');
  assert.equal(aerosols.publishedAt, '2026-12-12T04:59:59.000Z', 'updated used when published is missing');
  assert.equal(aerosols.summary, 'Plain content as summary fallback.');
});

test('077: RSS 1.0 (RDF) with dc:date', () => {
  const feed = parseFeed(fixture('rss1.xml').toString('utf8'), 'https://rdf.example.org/rss');
  assert.equal(feed.format, 'rss1');
  assert.equal(feed.entries.length, 1);
  assert.equal(feed.entries[0].guid, 'https://rdf.example.org/a1');
  assert.equal(feed.entries[0].publishedAt, '2026-12-08T06:00:00.000Z');
});

test('077: broken XML, HTML pages and entity declarations are refused', () => {
  assert.throws(() => parseFeed('<rss><channel><item></rss>', 'https://x.example.org/'), code('parse_error'));
  assert.throws(() => parseFeed('<?xml version="1.0"?><html><body/></html>', 'https://x.example.org/'), code('not_a_feed'));
  assert.throws(() => parseFeed(fixture('entities.xml').toString('utf8'), 'https://x.example.org/'), code('entity_declaration'));
  const many = '<rss version="2.0"><channel>' + '<item><title>t</title><link>https://x.example.org/a</link></item>'.repeat(501) + '</channel></rss>';
  assert.throws(() => parseFeed(many, 'https://x.example.org/'), code('too_many_entries'));
});

test('077: a missing space between attributes (real science.nasa.gov defect) is repaired and reported', () => {
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"\n xmlns:apod="https://science.nasa.gov/apod/"xmlns:media="http://search.yahoo.com/mrss/" >' +
    '<channel><title>NASA Science</title><item><title>Twin cyclones</title>' +
    '<link>https://science.example.org/eo/twin</link><pubDate>Fri, 11 Dec 2026 05:00:00 +0000</pubDate></item></channel></rss>';
  const feed = parseFeed(xml, 'https://science.example.org/feed/');
  assert.deepEqual(feed.repairs, ['attribute_spacing']);
  assert.equal(feed.entries[0].publishedAt, '2026-12-11T05:00:00.000Z');
  assert.deepEqual(parseFeed(fixture('rss1.xml').toString('utf8'), 'https://rdf.example.org/').repairs, []);
  // other defects are still refused
  assert.throws(() => parseFeed('<rss version="2.0"><channel><title>a</channel></rss>', 'https://x.example.org/'), code('parse_error'));
});

test('077: character sets from BOM, header and XML declaration', () => {
  const latin = Buffer.concat([
    Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss version="2.0"><channel><title>', 'latin1'),
    Buffer.from('Klimawandel in Österreich – Gletscher', 'latin1'),
    Buffer.from('</title></channel></rss>', 'latin1'),
  ]);
  const xmlDecl = decodeFeedBytes(latin, 'application/xml');
  assert.equal(xmlDecl.source, 'xml');
  assert.match(xmlDecl.text, /Österreich/);
  const win = Buffer.from([0x3c, 0x61, 0x3e, 0x93, 0x51, 0x94, 0x3c, 0x2f, 0x61, 0x3e]); // <a>“Q”</a> in windows-1252
  assert.equal(decodeFeedBytes(win, 'text/xml; charset=windows-1252').text, '<a>“Q”</a>');
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<a>ü</a>')]);
  assert.deepEqual(decodeFeedBytes(bom, 'text/xml; charset=latin1'), { text: '<a>ü</a>', charset: 'utf-8', source: 'bom' });
  assert.equal(decodeFeedBytes(Buffer.from('<a>ü</a>')).source, 'default');
  assert.equal(decodeFeedBytes(Buffer.from('<a>ü</a>'), 'text/xml; charset=bogus-charset').text, '<a>ü</a>');
});

test('077: dates in RFC 822 and ISO 8601 become UTC; unknown zones are refused', () => {
  const iso = (v) => parseFeedDate(v)?.iso ?? null;
  assert.equal(iso('Sun, 13 Dec 2026 09:30:00 GMT'), '2026-12-13T09:30:00.000Z');
  assert.equal(iso('13 Dec 2026 09:30:00 PDT'), '2026-12-13T16:30:00.000Z');
  assert.equal(iso('Sun, 13 Dec 26 09:30 +0530'), '2026-12-13T04:00:00.000Z');
  assert.equal(iso('Sun, 13 Dec 2026 09:30:00 CEST'), '2026-12-13T07:30:00.000Z');
  assert.equal(iso('2026-12-13T09:30:00.250-03:00'), '2026-12-13T12:30:00.000Z');
  assert.equal(iso('2026-12-13'), '2026-12-13T00:00:00.000Z');
  assert.equal(parseFeedDate('2026-12-13').assumedUtc, true);
  assert.equal(iso('Sun, 13 Dec 2026 09:30:00 XYZT'), null);
  assert.equal(iso('yesterday'), null);
  assert.equal(iso('2026-13-40T99:00:00Z'), null);
});

test('077: canonical URLs drop tracking, fragments and user info', () => {
  assert.equal(canonicalUrl('HTTPS://User:pw@Example.ORG:443/a?utm_campaign=x&b=1&gclid=2#frag'), 'https://example.org/a?b=1');
  assert.equal(canonicalUrl('/x', 'https://example.org/feeds/'), 'https://example.org/x');
  assert.equal(canonicalUrl('javascript:alert(1)'), null);
  assert.equal(canonicalUrl('mailto:a@example.org'), null);
});

/** Local feed server for redirect, conditional-request and error cases (no external network). */
async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    return await fn(base);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

test('077: fetch follows redirects, uses ETag/Last-Modified and adds no duplicates on re-fetch', async () => {
  const body = fixture('rss2.xml');
  let conditional = 0;
  let ignoreValidators = false;
  await withServer((req, res) => {
    if (req.url === '/old') return res.writeHead(301, { Location: '/feed' }).end();
    if (req.url === '/feed') {
      if (!ignoreValidators && req.headers['if-none-match'] === '"v1"') {
        conditional++;
        return res.writeHead(304, { ETag: '"v1"' }).end();
      }
      return res.writeHead(200, {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        ETag: '"v1"',
        'Last-Modified': 'Sat, 12 Dec 2026 10:00:00 GMT',
      }).end(body);
    }
    res.writeHead(404).end();
  }, async (base) => {
    const first = await fetchFeed(base + '/old');
    assert.equal(first.status, 'ok');
    assert.equal(first.finalUrl, base + '/feed');
    assert.equal(first.etag, '"v1"');
    assert.equal(first.lastModified, 'Sat, 12 Dec 2026 10:00:00 GMT');
    const seen = new Set(first.feed.entries.map((e) => e.dedupeKey));
    assert.equal(newEntries(first.feed.entries, new Set()).length, 4);

    const second = await fetchFeed(first.finalUrl, { etag: first.etag, lastModified: first.lastModified });
    assert.equal(second.status, 'not_modified');
    assert.equal(conditional, 1);

    ignoreValidators = true; // server that ignores validators: same items, nothing new
    const third = await fetchFeed(first.finalUrl, { etag: first.etag });
    assert.equal(third.status, 'ok');
    assert.equal(newEntries(third.feed.entries, seen).length, 0);
  });
});

test('077: error cases map to fixed codes', async () => {
  await withServer((req, res) => {
    switch (req.url) {
      case '/loop-a': return res.writeHead(302, { Location: '/loop-b' }).end();
      case '/loop-b': return res.writeHead(302, { Location: '/loop-a' }).end();
      case '/no-location': return res.writeHead(302).end();
      case '/ftp': return res.writeHead(302, { Location: 'ftp://example.org/feed' }).end();
      case '/busy': return res.writeHead(429, { 'Retry-After': '120' }).end();
      case '/down': return res.writeHead(503).end();
      case '/gone': return res.writeHead(410).end();
      case '/html': return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture('html.html'));
      case '/big': return res.writeHead(200, { 'Content-Type': 'application/xml' }).end('<rss>' + 'x'.repeat(4096) + '</rss>');
      case '/big-declared': return res.writeHead(200, { 'Content-Type': 'application/xml', 'Content-Length': '999999' }).end();
      case '/slow': return setTimeout(() => res.writeHead(200).end('<rss/>'), 2000);
      case '/broken': return res.writeHead(200, { 'Content-Type': 'application/xml' }).end('<rss><channel>');
      default: return res.writeHead(404).end();
    }
  }, async (base) => {
    await assert.rejects(fetchFeed(base + '/loop-a'), code('redirect_loop'));
    await assert.rejects(fetchFeed(base + '/no-location'), code('redirect_refused'));
    await assert.rejects(fetchFeed(base + '/ftp'), code('url_refused'));
    await assert.rejects(fetchFeed(base + '/busy'), (e) => code('rate_limited')(e) && e.detail.retryAfterSeconds === 120 && e.detail.status === 429);
    await assert.rejects(fetchFeed(base + '/down'), (e) => code('rate_limited')(e) && e.detail.status === 503);
    await assert.rejects(fetchFeed(base + '/gone'), (e) => code('http_error')(e) && e.detail.status === 410);
    await assert.rejects(fetchFeed(base + '/html'), code('unsupported_content'));
    await assert.rejects(fetchFeed(base + '/big', { maxBytes: 1024 }), code('too_large'));
    await assert.rejects(fetchFeed(base + '/big-declared', { maxBytes: 1024 }), code('too_large'));
    await assert.rejects(fetchFeed(base + '/slow', { timeoutMs: 200 }), code('timeout'));
    await assert.rejects(fetchFeed(base + '/broken'), code('parse_error'));
    await assert.rejects(fetchFeed('https://user:pw@example.org/feed'), code('url_refused'));
    await assert.rejects(fetchFeed('not a url'), code('url_refused'));
    // the 081 hook can refuse a redirect target
    await assert.rejects(
      fetchFeed(base + '/loop-a', { assertUrl: (u) => { if (u.pathname === '/loop-b') throw new FeedError('url_refused'); } }),
      code('url_refused'),
    );
    // error messages carry no URL or content
    const err = await fetchFeed(base + '/gone').catch((e) => e);
    assert.equal(err.message, 'Feed error: http_error (HTTP 410)');
  });
});

test('077: https never redirects down to http', async () => {
  const fakeFetch = async (url) =>
    url.startsWith('https://')
      ? new Response(null, { status: 301, headers: { Location: 'http://feeds.example.org/rss' } })
      : new Response('<rss version="2.0"><channel/></rss>', { headers: { 'Content-Type': 'application/rss+xml' } });
  await assert.rejects(fetchFeed('https://feeds.example.org/rss', { fetchImpl: fakeFetch }), code('redirect_refused'));
});
