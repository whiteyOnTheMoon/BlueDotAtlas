import { NextResponse, type NextRequest } from 'next/server';
import {
  findVoicePreview,
  getScriptVersion,
  listVoicePreviews,
  parseApiUuid,
  saveVoicePreview,
  scriptApprovalState,
  ttsGenerationStore,
  voicePreviewAudio,
  voicePreviewKey,
} from '@bluedotatlas/db/api';
import {
  normalisePreviewSettings,
  previewCacheInput,
  previewExcerpt,
  VOICE_PREVIEW_VERSION,
} from '@bluedotatlas/core/voice-preview';
import { resolveVoicePresets, VOICE_PRESETS } from '@bluedotatlas/core/voice-presets';
import { monthlyCapFromEnv } from '@bluedotatlas/providers/llm';
import { pcmToWav, runTts, TtsError, ttsAdapterFromEnv } from '@bluedotatlas/providers/tts';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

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

type Connection = Parameters<Parameters<typeof databaseAction>[0]>[0];

function projectId(raw: string) {
  try {
    return parseApiUuid(raw);
  } catch {
    return null;
  }
}

function ttsProblem(error: TtsError) {
  const status = ['disabled', 'not_configured'].includes(error.code)
    ? 409
    : ['approval_required', 'budget_exceeded'].includes(error.code)
      ? 402
      : ['unknown_voice', 'invalid_request'].includes(error.code)
        ? 400
        : 502;
  return problem(status, 'tts_' + error.code, error.message);
}

/** The approved script and its preview excerpt, or why there is none. */
async function approvedExcerpt(connection: Connection, id: string) {
  const state = await scriptApprovalState(connection, id);
  if (!state.latest) return { version: null, approved: false, excerpt: null };
  const latest = await getScriptVersion(connection, id);
  return {
    version: state.latest.version,
    approved: state.approval?.approved === true,
    excerpt: latest && state.approval?.approved ? previewExcerpt(latest.document) : null,
  };
}

/**
 * Roadmap 124: Voice Studio (wizard step 6). Presets the provider can produce, the excerpt
 * of the approved script a preview speaks, and the cached previews of the project.
 */
export async function readVoicePreviewsRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const { provider, adapter, available, hidden } = voiceProviderState();
  return databaseAction(async (connection) => {
    const script = await approvedExcerpt(connection, id);
    const previews = await listVoicePreviews(connection, id);
    return result({
      version: VOICE_PREVIEW_VERSION,
      provider: {
        ...provider,
        supportsStyle: adapter?.supports.style ?? false,
        nativeSpeed: adapter?.supports.nativeSpeed ?? false,
      },
      available: available.map((p) => ({
        ...p,
        languages: [
          ...new Set(
            [p.voice, ...p.alternatives].flatMap(
              (v) => adapter?.voices.find((x) => x.id === v.id)?.languages ?? [],
            ),
          ),
        ],
      })),
      hidden,
      script: {
        version: script.version,
        approved: script.approved,
        excerpt: script.excerpt,
      },
      previews,
    });
  });
}

/**
 * Roadmap 124: speaks the excerpt of the approved script with the chosen preset, voice,
 * language, pace and delivery. A preview with the same settings and text is served from the
 * cache and never paid for twice; new ones go through the budget check of the shared pot.
 */
export async function createVoicePreviewRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['presetId', 'voiceId', 'language', 'speed', 'style'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const parsed = normalisePreviewSettings(json);
  if (!parsed.ok) return problem(400, 'invalid_input', parsed.message, parsed.field);
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const state = voiceProviderState();
  if (!state.adapter)
    return problem(409, 'tts_' + state.provider.status, state.provider.message ?? '');
  const adapter = state.adapter;
  const preset = state.available.find((p) => p.id === parsed.settings.presetId);
  if (!preset)
    return problem(409, 'preset_unavailable', 'This preset is not available', 'presetId');
  const voice = [preset.voice, ...preset.alternatives].find(
    (v) => v.id === parsed.settings.voiceId,
  );
  if (!voice)
    return problem(400, 'invalid_input', 'This voice is not part of the preset', 'voiceId');
  const languages = adapter.voices.find((v) => v.id === voice.id)?.languages ?? [];
  if (
    !languages.some(
      (l) => l === parsed.settings.language || parsed.settings.language.startsWith(l + '-'),
    )
  )
    return problem(400, 'invalid_input', 'The voice does not speak this language', 'language');
  // Without delivery control the instruction would not change the audio: keep it out of the key.
  const settings = {
    ...parsed.settings,
    style: adapter.supports.style ? (parsed.settings.style ?? preset.style) : null,
  };
  return databaseAction(async (connection) => {
    const script = await approvedExcerpt(connection, id);
    if (script.version === null) return problem(409, 'no_script', 'The project has no script yet');
    if (!script.approved || !script.excerpt)
      return problem(
        409,
        'script_not_approved',
        'Approve the script (step 5) before listening to voices',
      );
    const text = script.excerpt.text;
    const cacheKey = voicePreviewKey(
      previewCacheInput({ id: adapter.provider, model: adapter.model }, settings, text),
    );
    const cached = await findVoicePreview(connection, id, cacheKey);
    if (cached) return result({ preview: cached, cached: true });
    try {
      const run = await runTts({
        adapter,
        request: {
          text,
          voiceId: settings.voiceId,
          language: settings.language,
          speed: settings.speed,
          style: settings.style,
        },
        store: ttsGenerationStore(connection),
        purpose: 'voice_preview',
        projectId: id,
        monthlyCapEur: monthlyCapFromEnv(process.env),
        retries: 1,
        timeoutMs: 60_000,
      });
      const preview = await saveVoicePreview(connection, {
        projectId: id,
        cacheKey,
        generationId: run.id,
        scriptVersion: script.version,
        presetId: preset.id,
        provider: adapter.provider,
        model: adapter.model,
        voiceId: settings.voiceId,
        language: settings.language,
        speed: settings.speed,
        style: settings.style,
        text,
        wav: pcmToWav(run.result.pcm, run.result.sampleRate),
        sampleRate: run.result.sampleRate,
        audioSeconds: run.result.durationSeconds,
      });
      return result({ preview, cached: false }, 201);
    } catch (error) {
      if (error instanceof TtsError) return ttsProblem(error);
      throw error;
    }
  });
}

/** Roadmap 124: the WAV of one cached preview (admin only, never public). */
export async function readVoicePreviewAudioRoute(
  request: NextRequest,
  params: Promise<{ id: string; previewId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const raw = await params;
  const id = projectId(raw.id);
  const previewId = projectId(raw.previewId);
  if (!id || !previewId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  return databaseAction(async (connection) => {
    const audio = await voicePreviewAudio(connection, id, previewId);
    if (!audio) return problem(404, 'not_found', 'Resource not found');
    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(audio.length),
        'Cache-Control': 'private, no-store',
        Vary: 'Cookie',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="voice-preview.wav"',
      },
    });
  });
}

export function rejectVoicePreviewsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectVoicePreviewAudioMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
