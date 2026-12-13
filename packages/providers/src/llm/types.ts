// Roadmap 113: exchangeable text models. Script Studio talks to `LlmAdapter`; which model runs
// is configuration. Every generation is stored with prompt, model, input, usage and cost.

export type LlmUsage = { inputTokens: number; outputTokens: number; thinkingTokens: number };

export type LlmRequest = {
  system: string;
  user: string;
  temperature: number;
  maxOutputTokens: number;
  /** Reasoning tokens the model may spend in addition; counted as output for cost. */
  thinkingBudget: number;
  /** Ask for a JSON answer. */
  json: boolean;
};

export type LlmResponse = {
  text: string;
  /** The exact model version the provider reports (e.g. a dated build). */
  modelVersion: string;
  usage: LlmUsage;
  finishReason: string;
};

export interface LlmAdapter {
  /** Provider id, e.g. `gemini`. */
  readonly provider: string;
  /** Requested model, e.g. `gemini-2.5-flash`. */
  readonly model: string;
  /** USD per one million tokens; null when the call is free (fixtures). */
  readonly pricing: { inputUsdPerM: number; outputUsdPerM: number } | null;
  generate(request: LlmRequest, signal: AbortSignal): Promise<LlmResponse>;
}

export type GenerationStatus = 'succeeded' | 'failed';

/** What is stored for every attempt (113 acceptance: traceable to prompt and data version). */
export type GenerationRecord = {
  projectId: string | null;
  purpose: string;
  promptId: string;
  promptVersion: string;
  promptHash: string;
  inputHash: string;
  input: unknown;
  provider: string;
  model: string;
  modelVersion: string | null;
  temperature: number;
  status: GenerationStatus;
  errorCode: string | null;
  output: string | null;
  usage: LlmUsage;
  estimatedCostEur: number;
  costEur: number;
  durationMs: number;
};

export interface GenerationStore {
  /** Sum of recorded LLM costs in the current UTC month, in EUR. */
  monthSpendEur(now: Date): Promise<number>;
  record(entry: GenerationRecord): Promise<{ id: string }>;
}
