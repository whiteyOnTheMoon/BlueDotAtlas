import type { NextRequest } from 'next/server';
import { resolveVoicePresets, VOICE_PRESETS } from '@bluedotatlas/core/voice-presets';
import { TtsError, ttsAdapterFromEnv } from '@bluedotatlas/providers/tts';
import { adminGate, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 123: the voice presets the configured TTS provider can actually produce. Presets
 * without a clearly licensed, online voice or without the needed delivery control are listed
 * as hidden with the reason; nothing is offered that cannot be generated.
 */
export function voiceProviderState(env: Record<string, string | undefined> = process.env) {
  try {
    const adapter = ttsAdapterFromEnv(env);
    return {
      provider: { id: adapter.provider, model: adapter.model, status: 'ready' as const },
      adapter,
      ...resolveVoicePresets(
        { id: adapter.provider, voices: adapter.voices, supportsStyle: adapter.supports.style },
        { allowTestVoices: adapter.provider === 'fixture' },
      ),
    };
  } catch (error) {
    if (!(error instanceof TtsError)) throw error;
    return {
      provider: { id: null, model: null, status: error.code, message: error.message },
      adapter: null,
      available: [],
      hidden: VOICE_PRESETS.map((p) => ({ id: p.id, label: p.label, reason: error.message })),
    };
  }
}

export async function readVoicePresetsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const { provider, available, hidden } = voiceProviderState();
  return result({ version: 'voice-presets-123-v1', provider, available, hidden });
}

export function rejectVoicePresetsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
