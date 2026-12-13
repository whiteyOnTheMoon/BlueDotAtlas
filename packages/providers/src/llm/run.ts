// Roadmap 113: one generation = budget check, bounded call with timeout and retry, and a
// stored record of prompt, model, input, usage, cost and output — also when it fails.
import { estimateMaxCostEur, costEur, LLM_BUDGET_DEFAULTS } from './budget.js';
import { LlmError, TRANSIENT_LLM_ERRORS } from './errors.js';
import { renderPrompt, type PromptTemplate } from './prompts.js';
import type { GenerationRecord, GenerationStore, LlmAdapter } from './types.js';

export type RunOptions = {
  adapter: LlmAdapter;
  prompt: PromptTemplate & { hash: string };
  input: Record<string, unknown>;
  store: GenerationStore;
  purpose: string;
  projectId?: string | null;
  monthlyCapEur?: number;
  /** Explicit operator approval for a job estimated at 1 EUR or more. */
  approvedMaxEur?: number;
  timeoutMs?: number;
  retries?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export type RunResult = {
  id: string;
  record: GenerationRecord;
};

export async function runGeneration(options: RunOptions): Promise<RunResult> {
  const { adapter, prompt, store } = options;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const rendered = renderPrompt(prompt, options.input);
  const request = {
    system: rendered.system,
    user: rendered.user,
    temperature: prompt.temperature,
    maxOutputTokens: prompt.maxOutputTokens,
    thinkingBudget: prompt.thinkingBudget,
    json: prompt.json,
  };
  const estimate = estimateMaxCostEur(adapter, request);
  const base: Omit<
    GenerationRecord,
    'status' | 'errorCode' | 'output' | 'usage' | 'costEur' | 'durationMs' | 'modelVersion'
  > = {
    projectId: options.projectId ?? null,
    purpose: options.purpose,
    promptId: prompt.id,
    promptVersion: prompt.version,
    promptHash: prompt.hash,
    inputHash: rendered.inputHash,
    input: options.input,
    provider: adapter.provider,
    model: adapter.model,
    temperature: prompt.temperature,
    estimatedCostEur: estimate,
  };
  const fail = async (code: string, extra: Partial<GenerationRecord> = {}) => {
    const record: GenerationRecord = {
      ...base,
      modelVersion: null,
      status: 'failed',
      errorCode: code,
      output: null,
      usage: { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
      costEur: 0,
      durationMs: 0,
      ...extra,
    };
    await store.record(record);
  };

  // Budget policy 016: approval from 1 EUR, never above the monthly pot.
  if (estimate >= LLM_BUDGET_DEFAULTS.approvalFromEur && !(options.approvedMaxEur! >= estimate)) {
    await fail('approval_required');
    throw new LlmError('approval_required');
  }
  const cap = Math.min(options.monthlyCapEur ?? LLM_BUDGET_DEFAULTS.monthlyCapEur, 25);
  if (estimate > 0 && (await store.monthSpendEur(now())) + estimate > cap) {
    await fail('budget_exceeded');
    throw new LlmError('budget_exceeded');
  }

  const retries = Math.min(Math.max(options.retries ?? 1, 0), 3);
  const started = Date.now();
  let lastError: LlmError = new LlmError('unreachable');
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    const signal = AbortSignal.timeout(options.timeoutMs ?? 60_000);
    try {
      const response = await adapter.generate(request, signal);
      const record: GenerationRecord = {
        ...base,
        modelVersion: response.modelVersion,
        status: 'succeeded',
        errorCode: null,
        output: response.text,
        usage: response.usage,
        costEur: costEur(
          adapter,
          response.usage.inputTokens,
          response.usage.outputTokens + response.usage.thinkingTokens,
        ),
        durationMs: Date.now() - started,
      };
      const { id } = await store.record(record);
      return { id, record };
    } catch (error) {
      lastError =
        error instanceof LlmError
          ? error
          : new LlmError(signal.aborted ? 'timeout' : 'unexpected_response');
      if (!TRANSIENT_LLM_ERRORS.has(lastError.code)) break;
    }
  }
  // A failed call may still have been billed; without usage we record the estimate as cost
  // only for upstream answers, so the monthly sum stays on the safe side.
  await fail(lastError.code, {
    durationMs: Date.now() - started,
    costEur: lastError.code === 'truncated' ? estimate : 0,
  });
  throw lastError;
}
