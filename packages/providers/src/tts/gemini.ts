// Roadmap 122: Gemini text-to-speech adapter (Gemini paid API approved, DEC-075). Same request
// shape as the 063 fetcher (scripts/fetch-tts-gemini-063.py). The key travels only in a header;
// errors carry fixed messages. Prices are operator configuration, never guessed here.
import { TtsError } from './errors.js';
import type { TtsAdapter, TtsRequest, TtsResult } from './types.js';
import { GEMINI_VOICES } from './voices.js';

export const GEMINI_TTS_DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LOCAL_TEST_BASE = /^http:\/\/127\.0\.0\.1:\d{2,5}\/v1beta$/;
/** Gemini audio output tokens per second of speech. */
export const GEMINI_AUDIO_TOKENS_PER_SECOND = 25;

export type GeminiTtsOptions = {
  apiKey: string;
  model: string;
  /** USD per million audio output tokens. */
  usdPerMAudioTokens: number;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

type Answer = {
  candidates?: {
    content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  modelVersion?: string;
};

/** Gemini has no rate parameter: speed is part of the delivery instruction. */
export function geminiInstruction(request: Pick<TtsRequest, 'speed' | 'style'>) {
  const pace =
    request.speed <= 0.9 ? ' Speak slowly.' : request.speed >= 1.1 ? ' Speak a little faster.' : '';
  const style = request.style?.trim() || 'a calm, clear documentary narrator';
  return `Read aloud as ${style}.${pace}`;
}

export function geminiTtsAdapter(options: GeminiTtsOptions): TtsAdapter {
  if (!options.apiKey) throw new TtsError('not_configured');
  if (!/^[a-z0-9][a-z0-9.-]{2,63}$/.test(options.model)) throw new TtsError('not_configured');
  if (!(options.usdPerMAudioTokens > 0)) throw new TtsError('not_configured');
  const base = options.baseUrl ?? GEMINI_TTS_DEFAULT_BASE;
  if (base !== GEMINI_TTS_DEFAULT_BASE && !LOCAL_TEST_BASE.test(base))
    throw new TtsError('not_configured');
  const fetchImpl = options.fetchImpl ?? fetch;
  const costUsd = (seconds: number) =>
    (seconds * GEMINI_AUDIO_TOKENS_PER_SECOND * options.usdPerMAudioTokens) / 1_000_000;
  return {
    provider: 'gemini',
    model: options.model,
    voices: GEMINI_VOICES,
    supports: { nativeSpeed: false, style: true, wordTimestamps: false },
    costUsd,
    async synthesize(request, signal): Promise<TtsResult> {
      if (!GEMINI_VOICES.some((v) => v.id === request.voiceId)) throw new TtsError('unknown_voice');
      const text = request.text.trim();
      if (!text || text.length > 4000) throw new TtsError('invalid_request');
      let response: Response;
      try {
        response = await fetchImpl(`${base}/models/${options.model}:generateContent`, {
          method: 'POST',
          redirect: 'error',
          credentials: 'omit',
          signal,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${geminiInstruction(request)} ${text}` }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: request.voiceId } },
              },
            },
          }),
        });
      } catch {
        throw new TtsError(signal.aborted ? 'timeout' : 'unreachable');
      }
      if (!response.ok) {
        await response.body?.cancel();
        const s = response.status;
        if (s === 400) throw new TtsError('invalid_request', { status: s });
        if (s === 401 || s === 403) throw new TtsError('unauthorized', { status: s });
        if (s === 429) throw new TtsError('rate_limited', { status: s });
        throw new TtsError('upstream_error', { status: s });
      }
      let body: Answer;
      try {
        const raw = await response.text();
        if (raw.length > 40_000_000) throw new Error('too large');
        body = JSON.parse(raw) as Answer;
      } catch {
        throw new TtsError('unexpected_response');
      }
      if (body.promptFeedback?.blockReason) throw new TtsError('blocked_content');
      const candidate = body.candidates?.[0];
      if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(candidate?.finishReason ?? ''))
        throw new TtsError('blocked_content');
      const part = candidate?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part?.inlineData?.data) throw new TtsError('no_audio');
      const mime = part.inlineData.mimeType ?? '';
      if (mime && !/^audio\/(l16|pcm)/i.test(mime)) throw new TtsError('unexpected_response');
      const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
      const pcm = base64ToBytes(part.inlineData.data);
      if (pcm.length < 2 || !(rate >= 8000 && rate <= 96000)) throw new TtsError('no_audio');
      const durationSeconds = pcm.length / 2 / rate;
      return {
        pcm,
        sampleRate: rate,
        durationSeconds,
        modelVersion:
          typeof body.modelVersion === 'string' ? body.modelVersion.slice(0, 120) : options.model,
        spokenText: text,
        costUsd: costUsd(durationSeconds),
      };
    },
  };
}

function base64ToBytes(data: string): Uint8Array {
  const clean = data.replace(/[^A-Za-z0-9+/]/g, '');
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i + 1 < clean.length; i += 4) {
    const a = table.indexOf(clean[i]!);
    const b = table.indexOf(clean[i + 1]!);
    const c = i + 2 < clean.length ? table.indexOf(clean[i + 2]!) : -1;
    const d = i + 3 < clean.length ? table.indexOf(clean[i + 3]!) : -1;
    out[o++] = (a << 2) | (b >> 4);
    if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
}
