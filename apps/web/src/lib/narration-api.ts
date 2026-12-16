import { NextResponse, type NextRequest } from 'next/server';
import {
  completeNarrationSegment,
  createNarrationTake,
  existingNarrationKeys,
  failNarrationTake,
  finishNarrationTake,
  getNarrationTake,
  getScriptVersion,
  latestAudioQaReport,
  listNarrationTakes,
  monthAiSpendEur,
  narrationAudioBytes,
  narrationAudioId,
  narrationTakeAudio,
  NarrationTakeRunning,
  nextNarrationSegments,
  recordAudioQaReport,
  recordScriptDependency,
  resumeNarrationTake,
  scriptApprovalState,
  ttsGenerationStore,
  voicePreviewKey,
} from '@bluedotatlas/db/api';
import { audioQaReport } from '@bluedotatlas/core/audio-qa';
import {
  assembleNarration,
  buildNarrationTiming,
  subtitleCues,
  subtitleQa,
  toSrt,
  toWebVtt,
} from '@bluedotatlas/core/narration-timing';
import { NARRATION_STEP_SEGMENTS, planNarration } from '@bluedotatlas/core/narration-audio';
import { normalisePreviewSettings } from '@bluedotatlas/core/voice-preview';
import { monthlyCapFromEnv } from '@bluedotatlas/providers/llm';
import {
  estimateTtsSeconds,
  parseWav,
  pcmToWav,
  runTts,
  TtsError,
  ttsCostEur,
} from '@bluedotatlas/providers/tts';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';
import { checkVoice, projectEntries, projectId, ttsProblem, voiceProviderState } from './voice-api';

/**
 * Roadmap 126: section-wise narration (NarrationAudio + AudioJobs). A take speaks every
 * segment of the approved script with one voice setting; segments whose audio already exists
 * under the same key are reused, so an edit to one scene regenerates only that scene's changed
 * segments. A take runs in short steps (POST …/run) that the studio repeats until it is done;
 * it survives a restart and can be resumed after a failure.
 */
type Connection = Parameters<Parameters<typeof databaseAction>[0]>[0];

const APPROVAL_FROM_EUR = 1;
const takeRef = (id: string) => 'take-' + id;

async function withDependencies(connection: Connection, id: string) {
  const state = await scriptApprovalState(connection, id);
  const voice = new Map(
    state.dependencies.filter((d) => d.kind === 'voice').map((d) => [d.refId, d]),
  );
  return { state, voice };
}

export async function readNarrationRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    const takes = await listNarrationTakes(connection, id);
    const { state, voice } = await withDependencies(connection, id);
    const latest = takes[0] ? await getNarrationTake(connection, id, takes[0].id) : null;
    const status = (takeId: string) => {
      const d = voice.get(takeRef(takeId));
      return d ? { status: d.status, reasons: d.reasons } : null;
    };
    return result({
      script: {
        version: state.latest?.version ?? null,
        approved: state.approval?.approved === true,
      },
      takes: takes.map((t) => ({ ...t, dependency: status(t.id) })),
      latest: latest
        ? {
            ...latest,
            dependency: status(latest.id),
            qa: await latestAudioQaReport(connection, id, latest.id),
          }
        : null,
    });
  });
}

/** Plans a take for the approved script; checks the job approval (1 EUR) and the pot. */
export async function createNarrationRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['presetId', 'voiceId', 'language', 'speed', 'style', 'approvedMaxEur'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  if (
    json.approvedMaxEur !== undefined &&
    !(
      typeof json.approvedMaxEur === 'number' &&
      json.approvedMaxEur > 0 &&
      json.approvedMaxEur <= 25
    )
  )
    return problem(400, 'invalid_input', 'approvedMaxEur must be 0–25 EUR', 'approvedMaxEur');
  const settingsInput = { ...json };
  delete settingsInput.approvedMaxEur;
  const parsed = normalisePreviewSettings(settingsInput);
  if (!parsed.ok) return problem(400, 'invalid_input', parsed.message, parsed.field);
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const provider = voiceProviderState();
  if (!provider.adapter)
    return problem(409, 'tts_' + provider.provider.status, provider.provider.message ?? '');
  const adapter = provider.adapter;
  const preset = provider.available.find((p) => p.id === parsed.settings.presetId);
  if (!preset)
    return problem(409, 'preset_unavailable', 'This preset is not available', 'presetId');
  const checked = checkVoice(adapter, preset, parsed.settings);
  if ('response' in checked) return checked.response;
  const settings = checked.settings;
  return databaseAction(async (connection) => {
    const state = await scriptApprovalState(connection, id);
    if (!state.latest) return problem(409, 'no_script', 'The project has no script yet');
    if (!state.approval?.approved)
      return problem(409, 'script_not_approved', 'Approve the script (step 5) before narration');
    const latest = await getScriptVersion(connection, id);
    const { saved, entries } = await projectEntries(connection, id);
    const plan = planNarration(
      latest!.document,
      { id: adapter.provider, model: adapter.model },
      settings,
      entries,
    );
    const keyed = plan.map((p) => ({ ...p, cacheKey: voicePreviewKey(p.cacheInput) }));
    const have = await existingNarrationKeys(
      connection,
      id,
      keyed.map((k) => k.cacheKey),
    );
    const todo = keyed.filter((k) => !have.has(k.cacheKey));
    const estimate = todo.reduce(
      (sum, k) =>
        sum + ttsCostEur(adapter.costUsd(estimateTtsSeconds(k.spokenText, settings.speed))),
      0,
    );
    if (estimate >= APPROVAL_FROM_EUR && !((json.approvedMaxEur as number) >= estimate))
      return problem(
        402,
        'tts_approval_required',
        `This take is estimated at ${estimate.toFixed(2)} EUR for ${todo.length} new segments; approve up to that amount to start it`,
        'approvedMaxEur',
      );
    const cap = monthlyCapFromEnv(process.env);
    if (estimate > 0 && (await monthAiSpendEur(connection, new Date())) + estimate > cap)
      return problem(402, 'tts_budget_exceeded', 'The monthly AI budget does not cover this take.');
    try {
      const take = await createNarrationTake(connection, {
        projectId: id,
        scriptVersion: latest!.version,
        contentHash: latest!.contentHash,
        pronunciationVersion: saved?.version ?? null,
        settings: {
          presetId: preset.id,
          provider: adapter.provider,
          model: adapter.model,
          voiceId: settings.voiceId,
          language: settings.language,
          speed: settings.speed,
          style: settings.style,
        },
        estimatedCostEur: estimate,
        segments: keyed.map((k) => ({
          sectionId: k.sectionId,
          segmentId: k.segmentId,
          position: k.index,
          text: k.text,
          spokenText: k.spokenText,
          cacheKey: k.cacheKey,
        })),
      });
      if (take.status === 'succeeded')
        await registerTake(connection, id, take.id, take.scriptVersion);
      return result({ take: await getNarrationTake(connection, id, take.id) }, 201);
    } catch (error) {
      if (error instanceof NarrationTakeRunning)
        return problem(
          409,
          'take_running',
          'Another narration take is still running; resume it first',
        );
      throw error;
    }
  });
}

/** Registers the finished take as voice work made from the script (120). */
async function registerTake(
  connection: Connection,
  id: string,
  takeId: string,
  scriptVersion: number,
) {
  try {
    await recordScriptDependency(connection, id, {
      kind: 'voice',
      refId: takeRef(takeId),
      scriptVersion,
    });
  } catch {
    // The script changed or lost its approval meanwhile: the take is not current work.
  }
}

/**
 * Roadmap 127: audio QA of a finished take — loudness (BS.1770), clipping, clicks, pauses,
 * sample rates and the normalisation gain per segment. Flagged segments are problems before
 * render.
 */
async function checkTakeAudio(
  connection: Connection,
  id: string,
  takeId: string,
  speed: number,
  confirmClicks: string[] = [],
) {
  const audio = await narrationTakeAudio(connection, id, takeId);
  // Clicks a person confirmed as clean stay confirmed while the segment's audio is the same.
  const audioOf = new Map(audio.map((a) => [a.segmentId, a.audioId]));
  const previous = await latestAudioQaReport(connection, id, takeId);
  const kept = (
    ((previous?.report as { clicksConfirmed?: { segmentId: string; audioId: string }[] })
      ?.clicksConfirmed ?? []) as { segmentId: string; audioId: string }[]
  ).filter((c) => audioOf.get(c.segmentId) === c.audioId);
  const confirmed = new Map(kept.map((c) => [c.segmentId, c.audioId]));
  for (const segmentId of confirmClicks) confirmed.set(segmentId, audioOf.get(segmentId)!);
  const report = audioQaReport(
    audio.map((a) => {
      const wav = parseWav(a.wav);
      return {
        segmentId: a.segmentId,
        samples: wav.samples,
        sampleRate: wav.sampleRate,
        words: a.text.trim().split(/\s+/).length,
        speed,
      };
    }),
    { clicksConfirmed: new Set(confirmed.keys()) },
  );
  if (confirmed.size)
    report.clicksConfirmed = [...confirmed].map(([segmentId, audioId]) => ({
      segmentId,
      audioId,
    }));
  const saved = await recordAudioQaReport(connection, {
    projectId: id,
    takeId,
    version: report.version,
    report: report as unknown as Record<string, unknown>,
    issues: report.summary.issues,
    warnings: report.summary.warnings,
  });
  return { ...saved, report, issues: report.summary.issues, warnings: report.summary.warnings };
}

export async function runAudioQaRoute(
  request: NextRequest,
  params: Promise<{ id: string; takeId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  // {} re-checks; {confirmClicks: [segmentId]} records that a person listened and found the
  // flagged clicks clean (139, DEC-175).
  if (
    !json ||
    typeof json !== 'object' ||
    Array.isArray(json) ||
    Object.keys(json).some((k) => k !== 'confirmClicks')
  )
    return problem(400, 'invalid_input', 'Expected {} or {"confirmClicks": [...]}', 'body');
  const confirmClicks = json.confirmClicks ?? [];
  if (
    !Array.isArray(confirmClicks) ||
    confirmClicks.length > 200 ||
    confirmClicks.some((x) => typeof x !== 'string' || !x || x.length > 100)
  )
    return problem(400, 'invalid_input', 'confirmClicks must list segment ids', 'confirmClicks');
  const raw = await params;
  const id = projectId(raw.id);
  const takeId = projectId(raw.takeId);
  if (!id || !takeId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  return databaseAction(async (connection) => {
    const take = await getNarrationTake(connection, id, takeId);
    if (!take) return problem(404, 'not_found', 'Resource not found');
    if (take.status !== 'succeeded')
      return problem(409, 'take_not_finished', 'Audio QA needs a finished take');
    if (confirmClicks.length) {
      const segments = new Set(
        (await narrationTakeAudio(connection, id, takeId)).map((a) => a.segmentId),
      );
      if (confirmClicks.some((x) => !segments.has(x as string)))
        return problem(400, 'invalid_input', 'Unknown segment of this take', 'confirmClicks');
    }
    return result(
      {
        qa: await checkTakeAudio(connection, id, takeId, take.speed, confirmClicks as string[]),
      },
      201,
    );
  });
}

/** One step: speaks up to four pending segments, reusing audio that appeared meanwhile. */
export async function runNarrationStepRoute(
  request: NextRequest,
  params: Promise<{ id: string; takeId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length)
    return problem(400, 'invalid_input', 'Expected an empty JSON object', 'body');
  const raw = await params;
  const id = projectId(raw.id);
  const takeId = projectId(raw.takeId);
  if (!id || !takeId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  const provider = voiceProviderState();
  return databaseAction(async (connection) => {
    let take = await getNarrationTake(connection, id, takeId);
    if (!take) return problem(404, 'not_found', 'Resource not found');
    if (take.status === 'succeeded') return result({ take });
    const latest = await getScriptVersion(connection, id);
    if (!latest || latest.version !== take.scriptVersion) {
      if (take.status === 'running')
        await failNarrationTake(connection, {
          takeId,
          segmentRowId: null,
          errorCode: 'script_changed',
        });
      return problem(
        409,
        'script_changed',
        'The script changed since this take was planned; start a new take',
      );
    }
    const adapter = provider.adapter;
    if (!adapter || adapter.provider !== take.provider || adapter.model !== take.model)
      return problem(
        409,
        'provider_changed',
        'The voice provider or model is not the one of this take',
      );
    if (take.status === 'failed' && !(await resumeNarrationTake(connection, takeId)))
      return problem(409, 'take_running', 'Another narration take is still running');
    const settings = {
      presetId: take.presetId,
      provider: take.provider,
      model: take.model,
      voiceId: take.voiceId,
      language: take.language,
      speed: take.speed,
      style: take.style,
    };
    for (const seg of await nextNarrationSegments(connection, takeId, NARRATION_STEP_SEGMENTS)) {
      const existing = await narrationAudioId(connection, id, seg.cacheKey);
      if (existing) {
        await completeNarrationSegment(connection, {
          takeId,
          segmentRowId: seg.id,
          projectId: id,
          reusedAudioId: existing,
        });
        continue;
      }
      try {
        const run = await runTts({
          adapter,
          request: {
            text: seg.spokenText,
            voiceId: settings.voiceId,
            language: settings.language,
            speed: settings.speed,
            style: settings.style,
          },
          store: ttsGenerationStore(connection),
          purpose: 'narration',
          projectId: id,
          monthlyCapEur: monthlyCapFromEnv(process.env),
          retries: 1,
          // One attempt and one retry stay below the ~100 s a proxy in front may allow.
          timeoutMs: 40_000,
        });
        await completeNarrationSegment(connection, {
          takeId,
          segmentRowId: seg.id,
          projectId: id,
          audio: {
            cacheKey: seg.cacheKey,
            generationId: run.id,
            settings,
            spokenText: seg.spokenText,
            wav: pcmToWav(run.result.pcm, run.result.sampleRate),
            sampleRate: run.result.sampleRate,
            audioSeconds: run.result.durationSeconds,
            costEur: run.record.costEur,
          },
        });
      } catch (error) {
        if (!(error instanceof TtsError)) throw error;
        await failNarrationTake(connection, {
          takeId,
          segmentRowId: seg.id,
          errorCode: error.code,
        });
        return ttsProblem(error);
      }
    }
    await finishNarrationTake(connection, takeId);
    take = (await getNarrationTake(connection, id, takeId))!;
    if (take.status === 'succeeded') {
      await registerTake(connection, id, takeId, take.scriptVersion);
      await checkTakeAudio(connection, id, takeId, take.speed);
    }
    return result({ take });
  });
}

export async function readNarrationAudioRoute(
  request: NextRequest,
  params: Promise<{ id: string; audioId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const raw = await params;
  const id = projectId(raw.id);
  const audioId = projectId(raw.audioId);
  if (!id || !audioId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  return databaseAction(async (connection) => {
    const audio = await narrationAudioBytes(connection, id, audioId);
    if (!audio) return problem(404, 'not_found', 'Resource not found');
    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(audio.length),
        'Cache-Control': 'private, no-store',
        Vary: 'Cookie',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="narration-segment.wav"',
      },
    });
  });
}

export function rejectNarrationMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectNarrationStepMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectAudioQaMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectNarrationAudioMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}

/**
 * Roadmap 128: word/segment timestamps, scene timeline and subtitles of a finished take,
 * derived deterministically from its stored audio (the providers return no word timings).
 */
/** Timing, cues and subtitle QA of a finished take, from its stored audio. */
export async function takeTiming(
  connection: Connection,
  id: string,
  takeId: string,
  scriptVersion: number,
) {
  const inputs = (await narrationTakeAudio(connection, id, takeId)).map((a) => {
    const wav = parseWav(a.wav);
    return {
      sectionId: a.sectionId,
      segmentId: a.segmentId,
      text: a.text,
      samples: wav.samples,
      sampleRate: wav.sampleRate,
    };
  });
  const timing = buildNarrationTiming({ takeId, scriptVersion }, inputs);
  const cues = subtitleCues(timing);
  return { inputs, timing, cues, qa: subtitleQa(timing, cues) };
}

export type TakeTimingFile = 'timing' | 'timestamps' | 'vtt' | 'srt' | 'wav';

const timingFiles: Record<Exclude<TakeTimingFile, 'timing'>, [string, string]> = {
  timestamps: ['application/json; charset=utf-8', 'timestamps.json'],
  vtt: ['text/vtt; charset=utf-8', 'subtitles.vtt'],
  srt: ['application/x-subrip; charset=utf-8', 'subtitles.srt'],
  wav: ['audio/wav', 'narration.wav'],
};

export async function readTakeTimingRoute(
  request: NextRequest,
  params: Promise<{ id: string; takeId: string }>,
  file: TakeTimingFile,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const raw = await params;
  const id = projectId(raw.id);
  const takeId = projectId(raw.takeId);
  if (!id || !takeId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  return databaseAction(async (connection) => {
    const take = await getNarrationTake(connection, id, takeId);
    if (!take) return problem(404, 'not_found', 'Resource not found');
    if (take.status !== 'succeeded')
      return problem(409, 'take_not_finished', 'Timestamps need a finished take');
    const { inputs, timing, cues, qa } = await takeTiming(
      connection,
      id,
      takeId,
      take.scriptVersion,
    );
    if (file === 'timing') return result({ timing, cues, qa });
    let body: Uint8Array;
    if (file === 'wav') {
      if (timing.sampleRate === null)
        return problem(409, 'sample_rate_mismatch', 'The segments differ in sample rate');
      const pcm = assembleNarration(timing, inputs);
      body = pcmToWav(
        new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength),
        timing.sampleRate,
      );
    } else {
      const text =
        file === 'vtt'
          ? toWebVtt(cues)
          : file === 'srt'
            ? toSrt(cues)
            : JSON.stringify({ ...timing, subtitles: { cues: cues.length } }, null, 2) + '\n';
      body = new TextEncoder().encode(text);
    }
    const [type, name] = timingFiles[file];
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        'Content-Type': type,
        'Content-Length': String(body.length),
        'Cache-Control': 'private, no-store',
        Vary: 'Cookie',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${file === 'wav' || file === 'vtt' ? 'inline' : 'attachment'}; filename="${name}"`,
      },
    });
  });
}

export function rejectTakeTimingMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
