// Roadmap 124 with the budget policy 016 (DEC-032): one TTS call = estimate, approval from
// 1 EUR, check against the shared monthly pot (AI and TTS), bounded call with retry and a
// stored record of what was spoken and what it cost — also when it fails.
import { LLM_BUDGET_DEFAULTS } from '../llm/budget.js';
import { TRANSIENT_TTS_ERRORS, TtsError } from './errors.js';
import type { TtsAdapter, TtsRequest, TtsResult } from './types.js';

/** Speaking rate used for estimates (words per second at speed 1). */
export const TTS_ESTIMATE_WORDS_PER_SECOND = 2.5;

/** Upper bound for the audio length of a text: half again the expected length, at least 2 s. */
export function estimateTtsSeconds(text: string, speed: number) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2, (words / TTS_ESTIMATE_WORDS_PER_SECOND / Math.max(speed, 0.5)) * 1.5);
}

export const ttsCostEur = (usd: number, eurPerUsd: number = LLM_BUDGET_DEFAULTS.eurPerUsd) =>
  Math.ceil(usd * eurPerUsd * 1_000_000) / 1_000_000;

export type TtsGenerationRecord = {
  projectId: string | null;
  purpose: string;
  provider: string;
  model: string;
  modelVersion: string | null;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
  text: string;
  status: 'succeeded' | 'failed';
  errorCode: string | null;
  audioSeconds: number;
  estimatedCostEur: number;
  costEur: number;
  durationMs: number;
};

/** Implemented by the db package; the monthly sum covers LLM and TTS (one pot). */
export type TtsGenerationStore = {
  monthSpendEur(now: Date): Promise<number>;
  record(entry: TtsGenerationRecord): Promise<{ id: string }>;
};

export type RunTtsOptions = {
  adapter: TtsAdapter;
  request: TtsRequest;
  store: TtsGenerationStore;
  purpose: string;
  projectId?: string | null;
  monthlyCapEur?: number;
  approvedMaxEur?: number;
  timeoutMs?: number;
  retries?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export async function runTts(
  options: RunTtsOptions,
): Promise<{ id: string; result: TtsResult; record: TtsGenerationRecord }> {
  const { adapter, request, store } = options;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  if (!adapter.voices.some((v) => v.id === request.voiceId)) throw new TtsError('unknown_voice');
  if (!request.text.trim() || request.text.length > 5000) throw new TtsError('invalid_request');
  const estimate = ttsCostEur(adapter.costUsd(estimateTtsSeconds(request.text, request.speed)));
  const base = {
    projectId: options.projectId ?? null,
    purpose: options.purpose,
    provider: adapter.provider,
    model: adapter.model,
    voiceId: request.voiceId,
    language: request.language,
    speed: request.speed,
    style: request.style,
    text: request.text,
    estimatedCostEur: estimate,
  };
  const fail = async (code: string, extra: Partial<TtsGenerationRecord> = {}) => {
    await store.record({
      ...base,
      modelVersion: null,
      status: 'failed',
      errorCode: code,
      audioSeconds: 0,
      costEur: 0,
      durationMs: 0,
      ...extra,
    });
  };
  if (estimate >= LLM_BUDGET_DEFAULTS.approvalFromEur && !(options.approvedMaxEur! >= estimate)) {
    await fail('approval_required');
    throw new TtsError('approval_required');
  }
  const cap = Math.min(options.monthlyCapEur ?? LLM_BUDGET_DEFAULTS.monthlyCapEur, 25);
  if (estimate > 0 && (await store.monthSpendEur(now())) + estimate > cap) {
    await fail('budget_exceeded');
    throw new TtsError('budget_exceeded');
  }
  const retries = Math.min(Math.max(options.retries ?? 1, 0), 3);
  const started = Date.now();
  let lastError = new TtsError('unreachable');
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    const signal = AbortSignal.timeout(options.timeoutMs ?? 90_000);
    try {
      const result = await adapter.synthesize(request, signal);
      const record: TtsGenerationRecord = {
        ...base,
        modelVersion: result.modelVersion,
        status: 'succeeded',
        errorCode: null,
        audioSeconds: result.durationSeconds,
        costEur: ttsCostEur(result.costUsd),
        durationMs: Date.now() - started,
      };
      const { id } = await store.record(record);
      return { id, result, record };
    } catch (error) {
      lastError =
        error instanceof TtsError
          ? error
          : new TtsError(signal.aborted ? 'timeout' : 'unexpected_response');
      if (!TRANSIENT_TTS_ERRORS.has(lastError.code)) break;
    }
  }
  // An upstream error without audio may still be billed: count the estimate, stay safe.
  await fail(lastError.code, {
    durationMs: Date.now() - started,
    costEur: ['no_audio', 'unexpected_response'].includes(lastError.code) ? estimate : 0,
  });
  throw lastError;
}
