// Roadmap 122/123: the voices this project may offer, with their terms. Only voices listed here
// can back a preset (123); everything a provider offers beyond this list stays hidden.
import type { TtsVoice } from './types.js';

const GEMINI_TERMS = {
  summary:
    'Gemini API prebuilt voice. Google does not claim ownership of generated output; use under the Gemini API Terms and Additional Terms. Paid tier for production (free-tier data may be used by Google; EEA/UK/CH apps must use paid services). Operator re-check required before publishing.',
  commercialUse: 'paid_tier_only' as const,
  url: 'https://ai.google.dev/gemini-api/terms',
  checkedAt: 'pending operator check (not reachable from the build sandbox)',
};

const gemini = (
  id: string,
  gender: TtsVoice['gender'],
  character: string,
  sampled: boolean,
): TtsVoice => ({
  provider: 'gemini',
  id,
  label: id,
  gender,
  languages: ['en'],
  character: character + (sampled ? '; sampled for film 063' : ''),
  license: GEMINI_TERMS,
  online: true,
});

/** Gemini 2.5 TTS prebuilt voices suitable for documentary narration. */
export const GEMINI_VOICES: TtsVoice[] = [
  gemini('Kore', 'female', 'Firm; voice of the accepted 063 film', true),
  gemini('Charon', 'male', 'Informative', true),
  gemini('Aoede', 'female', 'Breezy', true),
  gemini('Orus', 'male', 'Firm', true),
  gemini('Iapetus', 'male', 'Clear', true),
  gemini('Puck', 'male', 'Upbeat', true),
  gemini('Sulafat', 'female', 'Warm', false),
  gemini('Gacrux', 'female', 'Mature', false),
  gemini('Sadaltager', 'male', 'Knowledgeable', false),
  gemini('Achernar', 'female', 'Soft', false),
];

const KOKORO_TERMS = {
  summary:
    'Kokoro-82M v1.0 model and voicepacks under Apache License 2.0; runs locally (kokoro-onnx, MIT). No account, no cost; per-output review still required.',
  commercialUse: 'allowed' as const,
  url: 'https://huggingface.co/hexgrad/Kokoro-82M',
  checkedAt: '2026-11-20 (042)',
};

/** Local, free fallback. Runs offline in CI/the render container, not inside the web app. */
export const KOKORO_VOICES: TtsVoice[] = [
  {
    provider: 'kokoro',
    id: 'af_heart',
    label: 'Heart (US)',
    gender: 'female',
    languages: ['en'],
    character: 'Warm; demo voice of 063 v2',
    license: KOKORO_TERMS,
    online: false,
  },
  {
    provider: 'kokoro',
    id: 'bm_george',
    label: 'George (UK)',
    gender: 'male',
    languages: ['en'],
    character: 'Neutral British; 042 proof',
    license: KOKORO_TERMS,
    online: false,
  },
];

/** Synthetic test provider: never offered outside tests. */
export const FIXTURE_VOICES: TtsVoice[] = [
  {
    provider: 'fixture',
    id: 'synthetic-a',
    label: 'Synthetic A (test)',
    gender: 'female',
    languages: ['en'],
    character: 'Test signal, not speech',
    license: {
      summary: 'Generated test tone, not a voice.',
      commercialUse: 'unclear',
      url: 'about:blank',
      checkedAt: 'n/a',
    },
    online: true,
  },
  {
    provider: 'fixture',
    id: 'synthetic-b',
    label: 'Synthetic B (test)',
    gender: 'male',
    languages: ['en'],
    character: 'Test signal, not speech',
    license: {
      summary: 'Generated test tone, not a voice.',
      commercialUse: 'unclear',
      url: 'about:blank',
      checkedAt: 'n/a',
    },
    online: true,
  },
];
