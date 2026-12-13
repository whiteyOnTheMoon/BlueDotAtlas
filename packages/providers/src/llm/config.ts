// Roadmap 113: the model is configuration. `BDA_LLM_PROVIDER` chooses the adapter (default
// off). A paid adapter needs its key and operator-checked prices; without a reliable price
// there is no call (budget policy 016).
import { LlmError } from './errors.js';
import { geminiAdapter } from './gemini.js';
import type { LlmAdapter } from './types.js';

export const LLM_ENV = {
  provider: 'BDA_LLM_PROVIDER',
  model: 'BDA_LLM_MODEL',
  inputPrice: 'BDA_LLM_PRICE_INPUT_USD_PER_M',
  outputPrice: 'BDA_LLM_PRICE_OUTPUT_USD_PER_M',
  monthlyCap: 'BDA_LLM_MONTHLY_CAP_EUR',
  geminiKey: 'GEMINI_API_KEY',
  /** Tests only: a local server (http://127.0.0.1:<port>/v1beta); anything else is refused. */
  apiBase: 'BDA_LLM_API_BASE',
} as const;

export const LLM_DEFAULT_MODEL = 'gemini-2.5-flash';

const price = (raw: string | undefined) => {
  if (!raw || !/^\d+(\.\d+)?$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n > 0 && n < 1000 ? n : null;
};

export function llmAdapterFromEnv(
  env: Record<string, string | undefined>,
  extra: { fetchImpl?: typeof fetch; baseUrl?: string } = {},
): LlmAdapter {
  const provider = (env[LLM_ENV.provider] ?? 'off').trim().toLowerCase();
  if (provider === 'off' || provider === '') throw new LlmError('disabled');
  if (provider !== 'gemini') throw new LlmError('not_configured');
  const apiKey = env[LLM_ENV.geminiKey]?.trim();
  const input = price(env[LLM_ENV.inputPrice]);
  const output = price(env[LLM_ENV.outputPrice]);
  if (!apiKey || input === null || output === null) throw new LlmError('not_configured');
  return geminiAdapter({
    apiKey,
    model: (env[LLM_ENV.model] ?? LLM_DEFAULT_MODEL).trim(),
    pricing: { inputUsdPerM: input, outputUsdPerM: output },
    ...(env[LLM_ENV.apiBase] ? { baseUrl: env[LLM_ENV.apiBase]!.trim() } : {}),
    ...extra,
  });
}

/** Monthly cap from the environment, never above the policy pot of 25 EUR. */
export function monthlyCapFromEnv(env: Record<string, string | undefined>) {
  const n = price(env[LLM_ENV.monthlyCap]);
  return n === null ? 25 : Math.min(n, 25);
}
