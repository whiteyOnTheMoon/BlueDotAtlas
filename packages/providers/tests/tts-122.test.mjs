// Roadmap 122: exchangeable TTS interface, Gemini adapter against a local fake, WAV helpers.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import {
  fixtureTtsAdapter,
  GEMINI_VOICES,
  geminiInstruction,
  geminiTtsAdapter,
  KOKORO_VOICES,
  parseWav,
  pcmToWav,
  TtsError,
  ttsAdapterFromEnv,
} from '../dist/tts/index.js';

const req = { text: 'Polo became a Category 5 hurricane.', voiceId: 'Kore', language: 'en', speed: 1, style: null };

test('122: configuration is off by default and needs key and price for Gemini', () => {
  assert.throws(() => ttsAdapterFromEnv({}), (e) => e instanceof TtsError && e.code === 'disabled');
  assert.throws(() => ttsAdapterFromEnv({ BDA_TTS_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' }), (e) => e.code === 'not_configured');
  assert.throws(() => ttsAdapterFromEnv({ BDA_TTS_PROVIDER: 'gemini', BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS: '10' }), (e) => e.code === 'not_configured');
  assert.throws(() => ttsAdapterFromEnv({ BDA_TTS_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS: '10', BDA_TTS_API_BASE: 'https://evil.example/v1beta' }), (e) => e.code === 'not_configured');
  const a = ttsAdapterFromEnv({ BDA_TTS_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS: '10' });
  assert.equal(a.model, 'gemini-2.5-flash-preview-tts');
  // 10 USD per M audio tokens, 25 tokens/s: one minute costs 0.015 USD.
  assert.equal(Math.round(a.costUsd(60) * 1e6) / 1e6, 0.015);
});

test('122: every offered voice documents its terms; Kokoro is offline only', () => {
  for (const v of [...GEMINI_VOICES, ...KOKORO_VOICES]) {
    assert.ok(v.license.summary.length > 20 && v.license.url.startsWith('https://'), v.id);
    assert.ok(['female', 'male'].includes(v.gender));
  }
  assert.ok(GEMINI_VOICES.some((v) => v.id === 'Kore'));
  assert.ok(KOKORO_VOICES.every((v) => v.online === false && v.license.commercialUse === 'allowed'));
});

test('122: Gemini adapter sends voice and instruction, returns PCM and cost, maps errors', async () => {
  let seen;
  let mode = 'ok';
  const pcm = Buffer.alloc(48000); // 1 s at 24 kHz mono 16-bit
  const server = createServer((r, res) => {
    let body = '';
    r.on('data', (c) => (body += c));
    r.on('end', () => {
      seen = { headers: r.headers, body: JSON.parse(body), url: r.url };
      if (mode === '429') { res.writeHead(429); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (mode === 'empty') return res.end(JSON.stringify({ candidates: [{ finishReason: 'OTHER', content: { parts: [] } }] }));
      res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }], modelVersion: 'fake-tts' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const a = geminiTtsAdapter({ apiKey: 'SYNTHETIC-key', model: 'gemini-2.5-flash-preview-tts', usdPerMAudioTokens: 10, baseUrl: `http://127.0.0.1:${server.address().port}/v1beta` });
    const out = await a.synthesize({ ...req, speed: 0.85, style: 'a warm documentary narrator' }, new AbortController().signal);
    assert.equal(out.sampleRate, 24000);
    assert.equal(out.durationSeconds, 1);
    assert.ok(out.costUsd > 0);
    assert.equal(seen.headers['x-goog-api-key'], 'SYNTHETIC-key');
    assert.equal(seen.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
    assert.match(seen.body.contents[0].parts[0].text, /^Read aloud as a warm documentary narrator\. Speak slowly\. Polo/);
    await assert.rejects(a.synthesize({ ...req, voiceId: 'NotAVoice' }, new AbortController().signal), (e) => e.code === 'unknown_voice');
    mode = 'empty';
    await assert.rejects(a.synthesize(req, new AbortController().signal), (e) => e.code === 'no_audio');
    mode = '429';
    await assert.rejects(a.synthesize(req, new AbortController().signal), (e) => e.code === 'rate_limited' && !e.message.includes('SYNTHETIC'));
  } finally {
    server.close();
  }
  assert.equal(geminiInstruction({ speed: 1, style: null }), 'Read aloud as a calm, clear documentary narrator.');
});

test('122: fixture speaks longer for longer text and slower speed; WAV round trip', async () => {
  const f = fixtureTtsAdapter();
  const short = await f.synthesize({ ...req, voiceId: 'synthetic-a' }, new AbortController().signal);
  const slow = await f.synthesize({ ...req, voiceId: 'synthetic-a', speed: 0.8 }, new AbortController().signal);
  assert.ok(slow.durationSeconds > short.durationSeconds);
  const wav = pcmToWav(short.pcm, short.sampleRate);
  const info = parseWav(wav);
  assert.equal(info.sampleRate, 24000);
  assert.equal(info.channels, 1);
  assert.ok(Math.abs(info.durationSeconds - short.durationSeconds) < 1e-6);
  assert.throws(() => parseWav(new Uint8Array(10)), /not a WAV/);
});
