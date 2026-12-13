// Roadmap 113 with the budget policy 016 (DEC-032): one monthly pot of 25 EUR for AI and TTS;
// a single job from 1 EUR needs an explicit approval; no reliable estimate means no call.
import type { LlmAdapter } from './types.js';

export const LLM_BUDGET_DEFAULTS = {
  monthlyCapEur: 25,
  /** Jobs estimated at or above this need `approvedMaxEur`. */
  approvalFromEur: 1,
  /** Conservative USD→EUR: 1 USD counted as 1 EUR (overestimates). */
  eurPerUsd: 1,
} as const;

/** Rough token estimate for budgeting: four characters per token, rounded up. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function costEur(
  adapter: Pick<LlmAdapter, 'pricing'>,
  inputTokens: number,
  outputTokens: number,
  eurPerUsd: number = LLM_BUDGET_DEFAULTS.eurPerUsd,
) {
  if (!adapter.pricing) return 0;
  const usd =
    (inputTokens * adapter.pricing.inputUsdPerM + outputTokens * adapter.pricing.outputUsdPerM) /
    1_000_000;
  return Math.ceil(usd * eurPerUsd * 1_000_000) / 1_000_000;
}

/** Upper bound for one call: full input plus the whole output and thinking allowance. */
export function estimateMaxCostEur(
  adapter: Pick<LlmAdapter, 'pricing'>,
  request: { system: string; user: string; maxOutputTokens: number; thinkingBudget: number },
  eurPerUsd?: number,
) {
  return costEur(
    adapter,
    estimateTokens(request.system + request.user),
    request.maxOutputTokens + request.thinkingBudget,
    eurPerUsd,
  );
}
