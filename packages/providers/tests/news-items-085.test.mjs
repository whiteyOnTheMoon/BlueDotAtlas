import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLanguage, parseFeed } from '../dist/rss/index.js';

test('085: language tags are normalised or dropped', () => {
  assert.equal(normalizeLanguage('en-US'), 'en-us');
  assert.equal(normalizeLanguage(' de_AT '), 'de-at');
  assert.equal(normalizeLanguage('fil'), 'fil');
  for (const bad of ['', 'english', 'e', 'en-', 'en us', '<script>', 42, null]) {
    assert.equal(normalizeLanguage(bad), null, String(bad));
  }
});

test('085: RSS channel language and dc:language per item', () => {
  const xml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<title>Synthetic</title><link>https://feeds.example.org/</link><language>en-GB</language>
<item><title>A</title><link>https://feeds.example.org/a</link><guid isPermaLink="false">id-a</guid></item>
<item><title>B</title><link>https://feeds.example.org/b</link><dc:language>de</dc:language></item>
</channel></rss>`;
  const feed = parseFeed(xml);
  assert.equal(feed.language, 'en-gb');
  assert.deepEqual(
    feed.entries.map((e) => [e.title, e.language, e.guid]),
    [
      ['A', 'en-gb', 'id-a'],
      ['B', 'de', null],
    ],
  );
});

test('085: Atom xml:lang on feed and entry', () => {
  const xml = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="fr">
<title>Synthetic</title><id>urn:synthetic:feed</id><updated>2026-12-01T00:00:00Z</updated>
<entry><title>Un</title><id>urn:synthetic:1</id><link href="https://feeds.example.org/1"/><updated>2026-12-01T00:00:00Z</updated></entry>
<entry xml:lang="es"><title>Dos</title><id>urn:synthetic:2</id><link href="https://feeds.example.org/2"/><updated>2026-12-02T00:00:00Z</updated></entry>
</feed>`;
  const feed = parseFeed(xml);
  assert.equal(feed.language, 'fr');
  assert.deepEqual(
    feed.entries.map((e) => e.language),
    ['fr', 'es'],
  );
});
