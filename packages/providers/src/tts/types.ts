// Roadmap 122: the exchangeable text-to-speech interface. Voice Studio (M10) depends only on
// this; providers are swapped by configuration.

export type VoiceGender = 'female' | 'male';

/** A concrete voice a provider offers, with the terms that decide whether it may be used. */
export type TtsVoice = {
  provider: string;
  /** The provider's own voice name, e.g. "Kore". */
  id: string;
  label: string;
  gender: VoiceGender;
  /** BCP 47 tags the voice is used for in this project. */
  languages: string[];
  /** Short character from the provider's description. */
  character: string;
  /** Licence / terms summary and where it was checked. */
  license: {
    summary: string;
    commercialUse: 'allowed' | 'paid_tier_only' | 'unclear';
    url: string;
    checkedAt: string;
  };
  /** Usable from the web app (false: offline/CI-only provider). */
  online: boolean;
};

export type TtsRequest = {
  text: string;
  voiceId: string;
  language: string;
  /** 0.8–1.2; providers without a rate control express it in the style instruction. */
  speed: number;
  /** Delivery instruction, e.g. "calm documentary narrator". */
  style: string | null;
};

export type TtsResult = {
  /** PCM 16-bit little-endian, mono. */
  pcm: Uint8Array;
  sampleRate: number;
  durationSeconds: number;
  modelVersion: string;
  /** What was actually sent (after pronunciation rules, 125). */
  spokenText: string;
  costUsd: number;
};

export type TtsAdapter = {
  provider: string;
  model: string;
  voices: TtsVoice[];
  supports: { nativeSpeed: boolean; style: boolean; wordTimestamps: boolean };
  /** Cost in USD for a given audio length (estimate before, actual after). */
  costUsd(seconds: number): number;
  synthesize(request: TtsRequest, signal: AbortSignal): Promise<TtsResult>;
};
