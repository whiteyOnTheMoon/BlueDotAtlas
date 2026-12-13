// Roadmap 113: deterministic adapter for tests and offline runs. Free, no network.
import type { LlmAdapter, LlmRequest, LlmResponse } from './types.js';
import { estimateTokens } from './budget.js';

export function fixtureAdapter(
  respond: (request: LlmRequest) => string | Promise<string>,
  options: { model?: string; pricing?: LlmAdapter['pricing'] } = {},
): LlmAdapter {
  return {
    provider: 'fixture',
    model: options.model ?? 'fixture-v1',
    pricing: options.pricing ?? null,
    async generate(request, signal): Promise<LlmResponse> {
      if (signal.aborted) throw signal.reason;
      const text = await respond(request);
      return {
        text,
        modelVersion: options.model ?? 'fixture-v1',
        usage: {
          inputTokens: estimateTokens(request.system + request.user),
          outputTokens: estimateTokens(text),
          thinkingTokens: 0,
        },
        finishReason: 'STOP',
      };
    },
  };
}
