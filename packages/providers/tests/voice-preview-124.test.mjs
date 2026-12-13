// Roadmap 124: preview excerpt, settings, cache key and the budgeted TTS run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalisePreviewSettings,
  previewCacheInput,
  previewExcerpt,
} from '@bluedotatlas/core/voice-preview';
import { estimateTtsSeconds, fixtureTtsAdapter, runTts, TtsError } from '../dist/tts/index.js';

const seg = (id, text) => ({ id, text, sourceRefs: [], expectedDurationSeconds: 5, visualIntent: null, animationIntent: null });
const doc = (sections) => ({ sections });

test('124: the excerpt is the opening of the script, short and cut at a sentence', () => {
  const d = doc([
    { id: 's-hook', segments: [seg('g1', 'Polo grew fast.'), seg('g2', 'In one day its winds doubled.'), seg('g3', 'Nobody expected it.')] },
    { id: 's-two', segments: [seg('g4', 'Later text.')] },
  ]);
  const e = previewExcerpt(d);
  assert.equal(e.sectionId, 's-hook');
  assert.deepEqual(e.segmentIds, ['g1', 'g2', 'g3']);
  assert.equal(e.text, 'Polo grew fast. In one day its winds doubled. Nobody expected it.');
  const long = 'This sentence is about the storm. '.repeat(20).trim();
  const cut = previewExcerpt(doc([{ id: 's', segments: [seg('g', long)] }]), 120);
  assert.ok(cut.text.length <= 120 && cut.text.endsWith('.'), cut.text);
  const short = previewExcerpt(doc([{ id: 's', segments: [seg('a', 'One.'), seg('b', 'x'.repeat(400))] }]), 100);
  assert.deepEqual(short.segmentIds, ['a']);
});

test('124: settings are validated and pace snaps to 0.05 steps', () => {
  const ok = normalisePreviewSettings({ presetId: 'documentary_female', voiceId: 'Kore', language: 'en', speed: 0.92, style: '  calm   and warm ' });
  assert.ok(ok.ok);
  assert.equal(ok.settings.speed, 0.9);
  assert.equal(ok.settings.style, 'calm and warm');
  for (const [input, field] of [
    [{ presetId: 'x', voiceId: 'Kore', language: 'en', speed: 1.5 }, 'speed'],
    [{ presetId: 'x', voiceId: 'Kore', language: 'english', speed: 1 }, 'language'],
    [{ presetId: 'x', voiceId: '../etc', language: 'en', speed: 1 }, 'voiceId'],
    [{ presetId: 'x', voiceId: 'Kore', language: 'en', speed: 1, style: 'y'.repeat(241) }, 'style'],
  ])
    assert.equal(normalisePreviewSettings(input).field, field);
});

test('124: the cache key changes with every setting that changes the audio', () => {
  const s = { presetId: 'p', voiceId: 'Kore', language: 'en', speed: 1, style: null };
  const p = { id: 'gemini', model: 'm' };
  const base = previewCacheInput(p, s, 'Text.');
  assert.equal(base, previewCacheInput(p, { ...s, presetId: 'other' }, 'Text.'), 'preset name alone does not change audio');
  for (const changed of [
    previewCacheInput(p, { ...s, voiceId: 'Charon' }, 'Text.'),
    previewCacheInput(p, { ...s, speed: 1.05 }, 'Text.'),
    previewCacheInput(p, { ...s, style: 'calm' }, 'Text.'),
    previewCacheInput(p, s, 'Other text.'),
    previewCacheInput({ ...p, model: 'm2' }, s, 'Text.'),
  ])
    assert.notEqual(changed, base);
});

const store = (spent = 0) => {
  const records = [];
  return { records, monthSpendEur: async () => spent, record: async (r) => (records.push(r), { id: 'g' + records.length }) };
};
const request = { text: 'Polo grew fast. In one day its winds doubled.', voiceId: 'synthetic-a', language: 'en', speed: 1, style: null };

test('124: a TTS run records voice, text, audio length and cost', async () => {
  const s = store();
  const run = await runTts({ adapter: fixtureTtsAdapter({ usdPerMAudioTokens: 10 }), request, store: s, purpose: 'voice_preview', projectId: null });
  assert.equal(run.id, 'g1');
  assert.equal(s.records[0].status, 'succeeded');
  assert.equal(s.records[0].voiceId, 'synthetic-a');
  assert.ok(s.records[0].audioSeconds > 1);
  assert.ok(s.records[0].costEur > 0 && s.records[0].costEur <= s.records[0].estimatedCostEur);
  assert.ok(estimateTtsSeconds(request.text, 1) >= 2);
});

test('124: the shared pot and the approval threshold stop a run before any call', async () => {
  const adapter = fixtureTtsAdapter({ usdPerMAudioTokens: 10 });
  let called = false;
  const spy = { ...adapter, synthesize: async (...a) => ((called = true), adapter.synthesize(...a)) };
  const full = store(24.9999999);
  await assert.rejects(runTts({ adapter: spy, request, store: full, purpose: 'voice_preview', monthlyCapEur: 25 }), (e) => e instanceof TtsError && e.code === 'budget_exceeded');
  assert.equal(full.records[0].errorCode, 'budget_exceeded');
  const pricey = fixtureTtsAdapter({ usdPerMAudioTokens: 900 });
  const big = { ...request, text: 'word '.repeat(900) };
  const s = store();
  await assert.rejects(runTts({ adapter: { ...pricey, synthesize: spy.synthesize }, request: big, store: s, purpose: 'voice_preview' }), (e) => e.code === 'approval_required');
  assert.equal(called, false);
  await assert.rejects(runTts({ adapter, request: { ...request, voiceId: 'Kore' }, store: store(), purpose: 'x' }), (e) => e.code === 'unknown_voice');
});

test('124: a failed call is recorded and transient errors are retried once', async () => {
  const adapter = fixtureTtsAdapter();
  let calls = 0;
  const flaky = { ...adapter, synthesize: async () => { calls++; throw new TtsError('rate_limited'); } };
  const s = store();
  await assert.rejects(runTts({ adapter: flaky, request, store: s, purpose: 'voice_preview', sleep: async () => {} }), (e) => e.code === 'rate_limited');
  assert.equal(calls, 2);
  assert.equal(s.records.length, 1);
  assert.equal(s.records[0].status, 'failed');
});
