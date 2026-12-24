// Roadmap 139 (DEC-180): background research. Page candidates, suggestion parsing, the quote
// check for background facts and how the brief and the outline use them. Synthetic data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKGROUND_FACTS_PROMPT, BACKGROUND_MAX_ATTEMPTS, BACKGROUND_PAGES, BACKGROUND_PAGES_PROMPT, backgroundCandidates, backgroundClaimForFact, backgroundPagesPromptInput, backgroundPublisher, pageTitle, suggestedPagesFromModel } from '../dist/background-research.js';
import { factsFromModel } from '../dist/fact-extraction.js';
import { hostInstitution } from '../dist/independence.js';
import { draftOutlineFromBrief, OUTLINE_PROMPT, outlinePromptInput } from '../dist/outline.js';
import { BRIEF_MAX_FACTS } from '../dist/research-brief.js';

test('139: candidates — own pages first, suggestions only from institutions, then curated', () => {
  const c = backgroundCandidates({
    own: ['https://example.org/what-is-drought', ' https://www.drought.gov/what-is-drought ', 'ftp://x.org/a', 'not a url'],
    suggested: ['https://www.usgs.gov/water-science-school/droughts', 'https://blog.example.com/drought', 'https://www.drought.gov/what-is-drought/', 42],
    eventType: 'drought',
  });
  assert.deepEqual(c.map((x) => [x.origin, x.url]), [
    ['own', 'https://example.org/what-is-drought'],
    ['own', 'https://www.drought.gov/what-is-drought'],
    ['suggested', 'https://www.usgs.gov/water-science-school/droughts'],
    ...BACKGROUND_PAGES.drought.map((u) => ['curated', u]),
  ]);
  assert.equal(hostInstitution('https://www.drought.gov/x'), 'noaa');
  assert.equal(hostInstitution('https://www.climate.gov/x'), 'noaa');
  const many = backgroundCandidates({ suggested: Array.from({ length: 20 }, (_, i) => `https://www.nasa.gov/p${i}`) });
  assert.equal(many.length, BACKGROUND_MAX_ATTEMPTS);
  assert.deepEqual(backgroundCandidates({ eventType: 'unknown-type' }), []);
  for (const urls of Object.values(BACKGROUND_PAGES))
    for (const u of urls) assert.ok(hostInstitution(u), u + ' is an institution page');
});

test('139: suggestion answers — only well-formed URLs, malformed answers yield none', () => {
  assert.deepEqual(suggestedPagesFromModel('{"pages":[{"url":"https://www.noaa.gov/a","explains":"x"},{"url":3},{}]}'), ['https://www.noaa.gov/a']);
  assert.deepEqual(suggestedPagesFromModel('```json\n{"pages":[{"url":"https://www.nasa.gov/b"}]}\n```'), ['https://www.nasa.gov/b']);
  assert.deepEqual(suggestedPagesFromModel('not json'), []);
  assert.deepEqual(suggestedPagesFromModel('{"facts":[]}'), []);
  const input = backgroundPagesPromptInput({ label: 'Drought in the Four Corners', eventType: 'drought', places: ['Arizona'], members: [{ title: 'A wet turnaround' }] });
  assert.equal(input.eventType, 'drought');
  assert.match(input.titles, /A wet turnaround/);
  assert.match(BACKGROUND_PAGES_PROMPT.system, /drought\.gov/);
  assert.match(BACKGROUND_PAGES_PROMPT.system, /no news articles/);
});

test('139: background facts pass the same quote check and are stored as context', () => {
  const article = { ref: 'A1', url: 'https://www.drought.gov/what-is-drought', newsItemId: null, title: 'What is drought', publisher: backgroundPublisher('https://www.drought.gov/what-is-drought'), publishedAt: null, paragraphs: ['Drought is a deficiency of precipitation over an extended period of time, usually a season or more.', 'Higher temperatures increase evaporation, which dries soils and vegetation faster.'] };
  assert.equal(article.publisher, 'NOAA');
  assert.equal(backgroundPublisher('https://example.org/x'), 'example.org');
  const answer = JSON.stringify({ facts: [
    { article: 'A1', paragraph: 1, quote: 'a deficiency of precipitation over an extended period of time', statement: 'Drought is a lack of precipitation over an extended period.', kind: 'context', value: null, unit: null, observedAt: null, observedUntil: null },
    { article: 'A1', paragraph: 1, quote: 'Higher temperatures increase evaporation', statement: 'Higher temperatures increase evaporation.', kind: 'context', value: null, unit: null, observedAt: null, observedUntil: null },
    { article: 'A1', paragraph: 2, quote: 'droughts cost 9 billion dollars each year', statement: 'Droughts cost 9 billion dollars each year.', kind: 'context', value: null, unit: null, observedAt: null, observedUntil: null },
  ] });
  const parsed = factsFromModel(answer, [article], { maxFacts: 15 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.facts.length, 2);
  assert.equal(parsed.facts[1].paragraph, 2, 'found in the right paragraph');
  assert.deepEqual(parsed.rejected.map((r) => r.reason), ['quote not found on the page']);
  const stored = backgroundClaimForFact(parsed.facts[0], 'c-x', 'gen-1');
  assert.equal(stored.claim.kind, 'context');
  assert.equal(stored.claim.keyFigure, false);
  assert.equal(stored.evidence.kind, 'primary');
  assert.equal(stored.evidence.newsItemId, null);
  assert.equal(stored.status, 'supported');
  assert.match(stored.evidence.note, /claims\.background 1\.0/);
  assert.match(BACKGROUND_FACTS_PROMPT.system, /Never add knowledge/);
  const limited = factsFromModel(answer, [article], { maxFacts: 1 });
  assert.deepEqual(limited.rejected.map((r) => r.reason), ['limit reached', 'quote not found on the page']);
  assert.equal(pageTitle('<html><head><title> What is Drought? &amp; more</title></head></html>'), 'What is Drought? & more');
  assert.equal(pageTitle('<p>none</p>'), null);
});

test('139: the brief keeps up to 30 facts; the outline puts background into context and science', () => {
  assert.equal(BRIEF_MAX_FACTS, 30);
  const fact = (claimId, statement, kind, keyFigure = false) => ({ claimId, statement, figure: null, keyFigure, verdict: 'confirmed', when: '', caveats: [], sources: [{ publisher: 'NOAA', url: 'https://www.noaa.gov/x', locator: 'p', kind: 'primary' }], kind });
  const news = Array.from({ length: 6 }, (_, i) => fact('n' + i, `News fact ${i} about the drought.`, i === 0 ? 'measurement' : 'event', i === 0));
  const background = [
    fact('b1', 'Drought is a lack of precipitation over an extended period.', 'context'),
    fact('b2', 'Higher temperatures increase evaporation, which dries soils.', 'context'),
    fact('b3', 'Drought is measured with indices of rain, soil moisture and streamflow.', 'context'),
    fact('b4', 'Groundwater falls when wells pump faster than rain refills aquifers.', 'context'),
  ];
  const brief = {
    schema: 'research-brief.v1', version: 'v', topic: { key: 'c-x', title: 'Drought Synth', category: null, categoryLabel: null, places: [], point: null, score: 80, recommendation: 'go' },
    situation: 'A synthetic drought.', chronology: [], facts: [...news, ...background], uncertainties: [], notUsed: [], sources: [], visualIdeas: [],
    dramaturgy: [{ beat: 'hook', text: '', claimIds: ['n0'] }, { beat: 'evidence', text: '', claimIds: ['n1', 'n2', 'n3', 'n4', 'n5'] }],
    dataStand: [], readiness: { ready: true, issues: [] },
  };
  const outline = draftOutlineFromBrief({ projectId: '00000000-0000-4000-8000-000000000139', title: 'Drought Synth', basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, brief });
  const of = (section) => outline.chapters.find((c) => c.section === section)?.claimIds ?? [];
  assert.deepEqual(of('hook'), ['n0']);
  assert.deepEqual(of('event'), ['n1', 'n2', 'n3', 'n4', 'n5']);
  assert.deepEqual(of('science'), ['b2'], 'mechanism (evaporat…) to science');
  assert.deepEqual(of('context'), ['b1', 'b3', 'b4'], 'other background to context');
  const input = outlinePromptInput(brief);
  assert.equal(input.facts.find((f) => f.claimId === 'b1').background, true);
  assert.equal(input.facts.find((f) => f.claimId === 'n1').background, false);
  assert.equal(OUTLINE_PROMPT.version, '1.1');
  assert.match(OUTLINE_PROMPT.system, /"background": true/);
});
