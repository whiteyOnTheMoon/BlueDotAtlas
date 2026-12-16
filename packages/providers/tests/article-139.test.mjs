import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { FeedError, fetchArticle } from '../dist/rss/index.js';

// Roadmap 139 (DEC-171): page reader for the fact extraction, same guards as custom feeds (081).
async function serve(handler) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('fetchArticle refuses private addresses unless a test explicitly allows them', async () => {
  const { server, base } = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<p>Synthetic page</p>');
  });
  try {
    await assert.rejects(fetchArticle(base + '/a'), (e) => e instanceof FeedError);
    await assert.rejects(fetchArticle('ftp://example.org/a'), { code: 'url_refused' });
    const ok = await fetchArticle(base + '/a', { allowPrivateForTests: true, fetchImpl: fetch });
    assert.equal(ok.html, '<p>Synthetic page</p>');
  } finally {
    server.close();
  }
});

test('fetchArticle accepts HTML only, bounds size and follows redirects', async () => {
  const { server, base } = await serve((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{}');
    }
    if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': '5000' });
      return res.end('x'.repeat(5000));
    }
    if (req.url === '/moved') {
      res.writeHead(301, { location: '/final' });
      return res.end();
    }
    if (req.url === '/gone') {
      res.writeHead(404, { 'content-type': 'text/html' });
      return res.end('no');
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<p>Final ü</p>');
  });
  const opts = { allowPrivateForTests: true, fetchImpl: fetch };
  try {
    await assert.rejects(fetchArticle(base + '/json', opts), { code: 'unsupported_content' });
    await assert.rejects(fetchArticle(base + '/big', { ...opts, maxBytes: 1000 }), {
      code: 'too_large',
    });
    await assert.rejects(fetchArticle(base + '/gone', opts), { code: 'http_error' });
    const moved = await fetchArticle(base + '/moved', opts);
    assert.equal(moved.finalUrl, base + '/final');
    assert.equal(moved.html, '<p>Final ü</p>');
  } finally {
    server.close();
  }
});
