// Roadmap 122: deterministic synthetic "speech" for tests and local checks. It is a test
// signal (word-length tone bursts, pauses at punctuation), never offered as a voice.
import { TtsError } from './errors.js';
import type { TtsAdapter, TtsResult } from './types.js';
import { FIXTURE_VOICES } from './voices.js';

export const FIXTURE_SAMPLE_RATE = 24000;
const WORDS_PER_SECOND = 2.5;

export function fixtureTtsAdapter(options: { usdPerMAudioTokens?: number } = {}): TtsAdapter {
  const price = options.usdPerMAudioTokens ?? 0;
  const costUsd = (seconds: number) => (seconds * 25 * price) / 1_000_000;
  return {
    provider: 'fixture',
    model: 'synthetic-tts-1',
    voices: FIXTURE_VOICES,
    supports: { nativeSpeed: true, style: false, wordTimestamps: true },
    costUsd,
    async synthesize(request): Promise<TtsResult> {
      const voice = FIXTURE_VOICES.find((v) => v.id === request.voiceId);
      if (!voice) throw new TtsError('unknown_voice');
      const text = request.text.trim();
      if (!text) throw new TtsError('invalid_request');
      const rate = FIXTURE_SAMPLE_RATE;
      const tone = voice.gender === 'female' ? 220 : 130;
      const chunks: number[] = [];
      const push = (seconds: number, freq: number, amp: number) => {
        const n = Math.round(seconds * rate);
        for (let i = 0; i < n; i++) {
          const env = Math.min(1, i / 240, (n - i) / 240);
          chunks.push(Math.round(amp * env * Math.sin((2 * Math.PI * freq * i) / rate)));
        }
      };
      push(0.15, 0, 0);
      for (const token of text.split(/\s+/)) {
        const letters = token.replace(/[^\p{L}\p{N}]/gu, '').length || 1;
        push(
          Math.max(0.12, letters * 0.055) / (WORDS_PER_SECOND / 2.5) / request.speed,
          tone + letters * 7,
          9000,
        );
        push(/[.!?]$/.test(token) ? 0.45 : /[,;:]$/.test(token) ? 0.2 : 0.06, 0, 0);
      }
      push(0.2, 0, 0);
      const pcm = new Uint8Array(chunks.length * 2);
      const view = new DataView(pcm.buffer);
      chunks.forEach((s, i) => view.setInt16(i * 2, s, true));
      const durationSeconds = chunks.length / rate;
      return {
        pcm,
        sampleRate: rate,
        durationSeconds,
        modelVersion: 'synthetic-tts-1',
        spokenText: text,
        costUsd: costUsd(durationSeconds),
      };
    },
  };
}
