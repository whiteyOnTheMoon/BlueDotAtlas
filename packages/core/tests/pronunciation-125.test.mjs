// Roadmap 125: pronunciation dictionary – test words, provider hints and per-video overrides.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyPronunciations,
  DEFAULT_PRONUNCIATIONS,
  mergePronunciations,
  normalisePronunciations,
  speakNumbers,
} from '../dist/pronunciation.js';

test('125: test words of every kind are rewritten for the voice', () => {
  const cases = [
    ['NOAA and NASA watched', 'Noah and Nassa watched'],
    ['The ENSO cycle', 'The Enso cycle'],
    ['El Niño and La Niña', 'El Neen-yo and La Neen-ya'],
    ['the Coriolis effect', 'the Core-ee-oh-lis effect'],
    ['MODIS on GOES-16', 'Moe-dis on goes-16'],
    ['Sentinel-2 saw it', 'Sentinel two saw it'],
    ['the Saffir-Simpson scale', 'the Saffeer Simpson scale'],
  ];
  for (const [text, spoken] of cases)
    assert.equal(applyPronunciations(text, [], 'gemini').spokenText, spoken, text);
});

test('125: coordinates, numbers and units are spoken out', () => {
  assert.equal(speakNumbers('near 15.2°N, 120.5°W'), 'near 15.2 degrees north, 120.5 degrees west');
  assert.equal(speakNumbers('winds of 250 km/h at 915 hPa'), 'winds of 250 kilometres per hour at 915 hectopascals');
  assert.equal(speakNumbers('1,200 mm of rain, 30°C, -2 °C, up 12%'), '1200 millimetres of rain, 30 degrees Celsius, minus 2 degrees Celsius, up 12 percent');
  assert.equal(speakNumbers('140 kt and 65 m/s'), '140 knots and 65 metres per second');
  assert.equal(speakNumbers('the mm label stays'), 'the mm label stays', 'units only after a number');
});

test('125: whole words only, case rules respected, no double rewriting', () => {
  assert.equal(applyPronunciations('Nasa is not NASA', [], 'gemini').spokenText, 'Nasa is not Nassa');
  assert.equal(applyPronunciations('NOAAS', [], 'gemini').spokenText, 'NOAAS');
  // A respelling containing another term is not rewritten again.
  const r = applyPronunciations('El Niño', [{ term: 'Niño', say: 'X', kind: 'term' }], 'gemini');
  assert.equal(r.spokenText, 'El Neen-yo');
});

test('125: a per-video entry overrides the default and adds new terms', () => {
  const own = [
    { term: 'NOAA', say: 'N O A A', kind: 'agency', caseSensitive: true },
    { term: 'Otis', say: 'Oh-tis', kind: 'term' },
  ];
  const r = applyPronunciations('NOAA tracked Otis', own, 'gemini');
  assert.equal(r.spokenText, 'N O A A tracked Oh-tis');
  assert.deepEqual(r.applied.map((a) => a.source).sort(), ['project', 'project']);
  const merged = mergePronunciations(own);
  assert.equal(merged.filter((e) => e.term === 'NOAA').length, 1);
  assert.equal(merged.length, DEFAULT_PRONUNCIATIONS.length + 1);
  // Other videos still use the default.
  assert.equal(applyPronunciations('NOAA', [], 'gemini').spokenText, 'Noah');
});

test('125: Kokoro gets IPA markup where known, Gemini a respelling', () => {
  assert.equal(applyPronunciations('NOAA saw El Niño', [], 'kokoro').spokenText, '[NOAA](/nˈoʊə/) saw [El Niño](/ɛl nˈiːnjoʊ/)');
  assert.equal(applyPronunciations('MODIS', [], 'kokoro').spokenText, 'Moe-dis');
});

test('125: entries are validated', () => {
  assert.ok(normalisePronunciations([{ term: ' Otis ', say: 'Oh-tis', kind: 'term' }]).ok);
  for (const bad of [
    'x',
    [{ term: '', say: 'a', kind: 'term' }],
    [{ term: 'a', say: 'b', kind: 'magic' }],
    [{ term: 'a', say: '<speak>', kind: 'term' }],
    [{ term: 'a(b)', say: 'b', kind: 'term' }],
    [{ term: 'a', say: 'b', kind: 'term', extra: 1 }],
    [{ term: 'A', say: 'b', kind: 'term' }, { term: 'a', say: 'c', kind: 'term' }],
  ])
    assert.equal(normalisePronunciations(bad).ok, false, JSON.stringify(bad));
  for (const e of DEFAULT_PRONUNCIATIONS) assert.ok(normalisePronunciations([e]).ok, e.term);
});
