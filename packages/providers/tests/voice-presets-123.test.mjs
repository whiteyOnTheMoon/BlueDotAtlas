// Roadmap 123: presets point only to available, clearly licensed voices.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveVoicePresets, VOICE_PRESETS, voiceIsUsable } from '@bluedotatlas/core/voice-presets';
import { FIXTURE_VOICES, GEMINI_VOICES, KOKORO_VOICES } from '../dist/tts/voices.js';

test('123 acceptance: every Gemini preset resolves to an offered voice with documented terms', () => {
  const { available, hidden } = resolveVoicePresets({ id: 'gemini', voices: GEMINI_VOICES, supportsStyle: true });
  assert.deepEqual(available.map((p) => p.id), ['documentary_female', 'documentary_male', 'calm_narrator', 'science_presenter']);
  assert.deepEqual(hidden, []);
  assert.equal(available[0].voice.id, 'Kore');
  for (const p of available) {
    assert.ok(GEMINI_VOICES.includes(p.voice), p.id);
    assert.ok(voiceIsUsable(p.voice));
    for (const a of p.alternatives) assert.ok(voiceIsUsable(a));
  }
  // Every preferred voice exists in the provider's catalogue (no dead references).
  for (const preset of VOICE_PRESETS)
    for (const id of preset.voices.gemini ?? []) assert.ok(GEMINI_VOICES.some((v) => v.id === id), id);
});

test('123: styles a provider cannot produce are hidden; offline or unclear voices never back a preset', () => {
  const kokoro = resolveVoicePresets({ id: 'kokoro', voices: KOKORO_VOICES, supportsStyle: false });
  assert.deepEqual(kokoro.available, [], 'Kokoro is offline only');
  assert.match(kokoro.hidden.find((h) => h.id === 'calm_narrator').reason, /cannot control the delivery/);
  const online = KOKORO_VOICES.map((v) => ({ ...v, online: true }));
  const local = resolveVoicePresets({ id: 'kokoro', voices: online, supportsStyle: false });
  assert.deepEqual(local.available.map((p) => p.voice.id), ['af_heart', 'bm_george']);
  const unclear = GEMINI_VOICES.map((v) => ({ ...v, license: { ...v.license, commercialUse: 'unclear' } }));
  assert.equal(resolveVoicePresets({ id: 'gemini', voices: unclear, supportsStyle: true }).available.length, 0);
  assert.equal(resolveVoicePresets({ id: 'fixture', voices: FIXTURE_VOICES, supportsStyle: false }).available.length, 0, 'test voices only on request');
  assert.equal(resolveVoicePresets({ id: 'fixture', voices: FIXTURE_VOICES, supportsStyle: true }, { allowTestVoices: true }).available.length, 4);
});
