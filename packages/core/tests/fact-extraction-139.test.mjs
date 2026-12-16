import assert from 'node:assert/strict';
import test from 'node:test';
import {
  articleParagraphs,
  chooseArticles,
  claimForFact,
  factPromptInput,
  factsFromModel,
  numbersIn,
} from '../dist/fact-extraction.js';

const PAGE = `<!doctype html><html><head><title>t</title><style>p{}</style></head><body>
<header><p>Site header with a long navigation paragraph that must not be read at all.</p></header>
<nav><ul><li>Home page link text</li></ul></nav>
<article>
<h1>A Wet Turnaround</h1>
<p>Synthetic: Heavy rain in October 2026 filled the reservoir to 61&nbsp;percent of capacity, up from 23 percent in June.</p>
<p>Synthetic: Scientists at the agency said the soil moisture recovered across 1,200 square kilometers within two weeks.</p>
<script>var p = "<p>not text</p>";</script>
<p>Short.</p>
<ul><li>Synthetic: the drought had lasted 14 months.</li></ul>
</article>
<footer><p>Footer text that is long enough to count as a paragraph but must be dropped.</p></footer>
</body></html>`;

const article = (over = {}) => ({
  ref: 'A1',
  url: 'https://earthobservatory.nasa.gov/images/1/synthetic',
  newsItemId: '00000000-0000-4000-8000-000000000001',
  title: 'A Wet Turnaround',
  publisher: 'NASA',
  publishedAt: '2026-12-10T00:00:00.000Z',
  paragraphs: articleParagraphs(PAGE),
  ...over,
});

test('articleParagraphs keeps the readable article text only', () => {
  const p = articleParagraphs(PAGE);
  assert.deepEqual(p, [
    'Synthetic: Heavy rain in October 2026 filled the reservoir to 61 percent of capacity, up from 23 percent in June.',
    'Synthetic: Scientists at the agency said the soil moisture recovered across 1,200 square kilometers within two weeks.',
    'Synthetic: the drought had lasted 14 months.',
  ]);
  assert.equal(numbersIn('1,200.5 km and 61 percent, 3,4')[0], '1200.5');
  const input = factPromptInput('Drought', [article()]);
  assert.match(input.articles, /A1 ¶2: Synthetic: Scientists/);
});

test('factsFromModel keeps only facts whose quote and numbers are on the page', () => {
  const a = article();
  const answer = JSON.stringify({
    facts: [
      {
        article: 'A1',
        paragraph: 1,
        quote: 'filled the reservoir to 61 percent of capacity',
        statement: 'Rain filled the reservoir to 61 percent of capacity.',
        kind: 'measurement',
        value: 61,
        unit: 'percent',
        observedAt: '2026-10-01',
        observedUntil: '2026-10-31',
      },
      // Wrong paragraph number: the quote is found in paragraph 2 instead.
      {
        article: 'A1',
        paragraph: 1,
        quote: 'soil moisture recovered across 1,200 square kilometers',
        statement: 'Soil moisture recovered across 1,200 square kilometers.',
        kind: 'measurement',
        value: 1200,
        unit: 'km²',
        observedAt: null,
        observedUntil: null,
      },
      // Invented quote.
      {
        article: 'A1',
        paragraph: 1,
        quote: 'the reservoir reached a record high never seen before',
        statement: 'The reservoir reached a record high.',
        kind: 'event',
        value: null,
        unit: null,
      },
      // Number not in the quote.
      {
        article: 'A1',
        paragraph: 3,
        quote: 'the drought had lasted 14 months',
        statement: 'The drought had lasted 15 months.',
        kind: 'event',
        value: null,
        unit: null,
      },
      // Measurement without value; unknown article; duplicate.
      {
        article: 'A1',
        paragraph: 3,
        quote: 'the drought had lasted 14 months',
        statement: 'The drought lasted long.',
        kind: 'measurement',
        value: null,
      },
      {
        article: 'A9',
        paragraph: 1,
        quote: 'x'.repeat(30),
        statement: 'Something else.',
        kind: 'event',
      },
      {
        article: 'A1',
        paragraph: 1,
        quote: 'filled the reservoir to 61 percent of capacity',
        statement: 'Rain filled the reservoir to 61 percent of capacity.',
        kind: 'event',
        value: null,
      },
    ],
  });
  const out = factsFromModel('```json\n' + answer + '\n```', [a]);
  assert.equal(out.ok, true);
  assert.deepEqual(
    out.facts.map((f) => [f.paragraph, f.value, f.observedAt]),
    [
      [1, 61, '2026-10-01T00:00:00.000Z'],
      [2, 1200, null],
    ],
  );
  assert.deepEqual(
    out.rejected.map((r) => r.reason),
    [
      'quote not found on the page',
      'number in the statement is not in the quote',
      'measurement without value',
      'unknown article',
      'duplicate',
    ],
  );
  assert.deepEqual(factsFromModel('no json', [a]), { ok: false, error: 'not JSON' });
  assert.equal(factsFromModel('{"x":1}', [a]).ok, false);
});

test('claimForFact: institution pages are primary and supported, others unverified', () => {
  const [fact] = factsFromModel(
    JSON.stringify({
      facts: [
        {
          article: 'A1',
          paragraph: 1,
          quote: 'filled the reservoir to 61 percent of capacity',
          statement: 'Rain filled the reservoir to 61 percent of capacity.',
          kind: 'measurement',
          value: 61,
          unit: 'percent',
        },
      ],
    }),
    [article()],
  ).facts;
  const primary = claimForFact(fact, 'c-1', 'gen-1');
  assert.equal(primary.status, 'supported');
  assert.equal(primary.claim.status, 'unverified');
  assert.equal(primary.claim.keyFigure, true);
  assert.equal(primary.evidence.kind, 'primary');
  assert.equal(primary.evidence.locator, 'paragraph 1');
  assert.equal(primary.evidence.reportedValue, 61);
  assert.match(primary.evidence.note, /claims\.extract 1\.0, generation gen-1/);
  const news = claimForFact(
    { ...fact, article: article({ url: 'https://news.example.org/a', publisher: 'Example News' }) },
    'c-1',
    'gen-1',
  );
  assert.equal(news.status, 'unverified');
  assert.equal(news.evidence.kind, 'secondary');
});

test('chooseArticles prefers institution sites, then the newest, at most three', () => {
  const m = (id, url, at) => ({ newsItemId: id, originalUrl: url, publishedAt: at });
  const chosen = chooseArticles([
    m('1', 'https://news.example.org/a', '2026-12-12'),
    m('2', 'https://earthobservatory.nasa.gov/x', '2026-12-01'),
    m('3', 'https://news.example.org/b', '2026-12-14'),
    m('4', 'https://news.example.org/b', '2026-12-15'),
    m('5', 'ftp://example.org/c', '2026-12-16'),
    m('6', 'https://other.example.net/d', '2026-12-02'),
  ]);
  assert.deepEqual(
    chosen.map((c) => c.newsItemId),
    ['2', '3', '1'],
  );
});
