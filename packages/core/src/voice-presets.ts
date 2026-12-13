/**
 * Roadmap 123: Voice Studio presets. A preset is an editorial choice (character, delivery,
 * pace); it only appears when the configured provider offers one of its voices with clear
 * terms and can express its delivery. Nothing is shown that cannot actually be produced.
 */
export const VOICE_PRESETS_VERSION = 'voice-presets-123-v1';

export const voicePresetIds = [
  'documentary_female',
  'documentary_male',
  'calm_narrator',
  'science_presenter',
] as const;
export type VoicePresetId = (typeof voicePresetIds)[number];

export type VoicePresetDefinition = {
  id: VoicePresetId;
  label: string;
  description: string;
  /** Delivery instruction for providers with style control. */
  style: string;
  speed: number;
  /** True when the preset is defined by its delivery and needs style control. */
  needsStyle: boolean;
  /** Voice ids in order of preference, per provider. */
  voices: Record<string, string[]>;
};

export const VOICE_PRESETS: VoicePresetDefinition[] = [
  {
    id: 'documentary_female',
    label: 'Documentary – Female',
    description:
      'Warm, engaging narrator with quiet suspense. The voice of the accepted hurricane film.',
    style: 'a warm, engaging documentary narrator, calm but with quiet suspense',
    speed: 1,
    needsStyle: false,
    voices: {
      gemini: ['Kore', 'Aoede', 'Sulafat'],
      kokoro: ['af_heart'],
      fixture: ['synthetic-a'],
    },
  },
  {
    id: 'documentary_male',
    label: 'Documentary – Male',
    description: 'Steady, informative narrator for long-form films.',
    style: 'a steady, engaging documentary narrator, calm but with quiet suspense',
    speed: 1,
    needsStyle: false,
    voices: {
      gemini: ['Charon', 'Orus', 'Iapetus'],
      kokoro: ['bm_george'],
      fixture: ['synthetic-b'],
    },
  },
  {
    id: 'calm_narrator',
    label: 'Calm Narrator',
    description: 'Soft and unhurried, for reflective chapters and nature topics.',
    style: 'a calm, unhurried narrator with a soft, steady voice',
    speed: 0.9,
    needsStyle: true,
    voices: { gemini: ['Achernar', 'Sulafat', 'Iapetus'], fixture: ['synthetic-a'] },
  },
  {
    id: 'science_presenter',
    label: 'Science Presenter',
    description: 'Clear, precise and friendly, for explaining mechanisms and data.',
    style: 'a clear, knowledgeable science presenter, friendly and precise',
    speed: 1.05,
    needsStyle: true,
    voices: { gemini: ['Sadaltager', 'Charon', 'Kore'], fixture: ['synthetic-b'] },
  },
];

/** The subset of a provider voice the presets need (see @bluedotatlas/providers/tts). */
export type PresetVoice = {
  id: string;
  label: string;
  gender: 'female' | 'male';
  character: string;
  online: boolean;
  license: {
    summary: string;
    commercialUse: 'allowed' | 'paid_tier_only' | 'unclear';
    url: string;
  };
};

export type ResolvedVoicePreset = {
  id: VoicePresetId;
  label: string;
  description: string;
  style: string;
  speed: number;
  provider: string;
  voice: PresetVoice;
  /** Other licensed voices of the same preset the editor may switch to (124). */
  alternatives: PresetVoice[];
};

export type HiddenVoicePreset = { id: VoicePresetId; label: string; reason: string };

/** A voice may back a preset only when it is usable online and its terms are clear. */
export const voiceIsUsable = (v: PresetVoice) =>
  v.online && v.license.commercialUse !== 'unclear' && /^https:\/\//.test(v.license.url);

export function resolveVoicePresets(
  provider: { id: string; voices: PresetVoice[]; supportsStyle: boolean },
  options: { allowTestVoices?: boolean } = {},
): { available: ResolvedVoicePreset[]; hidden: HiddenVoicePreset[] } {
  const available: ResolvedVoicePreset[] = [];
  const hidden: HiddenVoicePreset[] = [];
  const testProvider = provider.id === 'fixture';
  for (const preset of VOICE_PRESETS) {
    const wanted = preset.voices[provider.id] ?? [];
    const voices = wanted
      .map((id) => provider.voices.find((v) => v.id === id))
      .filter(
        (v): v is PresetVoice =>
          !!v && (voiceIsUsable(v) || (testProvider && !!options.allowTestVoices)),
      );
    if (preset.needsStyle && !provider.supportsStyle) {
      hidden.push({
        id: preset.id,
        label: preset.label,
        reason: `${provider.id} cannot control the delivery this preset needs`,
      });
    } else if (voices.length === 0) {
      hidden.push({
        id: preset.id,
        label: preset.label,
        reason: `${provider.id} offers no clearly licensed voice for this preset`,
      });
    } else {
      available.push({
        id: preset.id,
        label: preset.label,
        description: preset.description,
        style: preset.style,
        speed: preset.speed,
        provider: provider.id,
        voice: voices[0]!,
        alternatives: voices.slice(1),
      });
    }
  }
  return { available, hidden };
}
