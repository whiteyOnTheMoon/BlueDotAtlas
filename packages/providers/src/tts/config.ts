// Roadmap 122: provider selection by environment. Off by default; Gemini needs the operator's
// key and a price per million audio tokens; the fixture is for tests only.
import { TtsError } from './errors.js';
import { fixtureTtsAdapter } from './fixture.js';
import { geminiTtsAdapter } from './gemini.js';
import type { TtsAdapter } from './types.js';

export const TTS_PROVIDERS = ['off', 'gemini', 'fixture'] as const;

export function ttsAdapterFromEnv(env: Record<string, string | undefined>): TtsAdapter {
  const provider = (env.BDA_TTS_PROVIDER ?? 'off').trim();
  if (provider === 'off' || provider === '') throw new TtsError('disabled');
  const price = Number(env.BDA_TTS_PRICE_USD_PER_M_AUDIO_TOKENS);
  if (provider === 'fixture')
    return fixtureTtsAdapter({
      usdPerMAudioTokens: Number.isFinite(price) && price > 0 ? price : 0,
    });
  if (provider !== 'gemini') throw new TtsError('not_configured');
  if (!(Number.isFinite(price) && price > 0)) throw new TtsError('not_configured');
  return geminiTtsAdapter({
    apiKey: env.GEMINI_API_KEY ?? '',
    model: (env.BDA_TTS_MODEL ?? 'gemini-2.5-flash-preview-tts').trim(),
    usdPerMAudioTokens: price,
    ...(env.BDA_TTS_API_BASE ? { baseUrl: env.BDA_TTS_API_BASE } : {}),
  });
}
