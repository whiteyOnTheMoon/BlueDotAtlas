// Roadmap 113: Gemini text adapter (paid API approved by the operator, DEC-075). Calls the
// official REST endpoint with the key in a header; nothing of the key, prompt or answer ever
// appears in errors. Prices are configuration checked by the operator, never guessed here.
import { LlmError } from './errors.js';
import type { LlmAdapter, LlmRequest, LlmResponse } from './types.js';

export const GEMINI_DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LOCAL_TEST_BASE = /^http:\/\/127\.0\.0\.1:\d{2,5}\/v1beta$/;

export type GeminiOptions = {
  apiKey: string;
  model: string;
  pricing: { inputUsdPerM: number; outputUsdPerM: number };
  /** Only the official endpoint or a local test server. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  userAgent?: string;
};

type GeminiAnswer = {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  modelVersion?: string;
};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function geminiAdapter(options: GeminiOptions): LlmAdapter {
  if (!options.apiKey) throw new LlmError('not_configured');
  if (!/^[a-z0-9][a-z0-9.-]{2,63}$/.test(options.model)) throw new LlmError('not_configured');
  const base = options.baseUrl ?? GEMINI_DEFAULT_BASE;
  if (base !== GEMINI_DEFAULT_BASE && !LOCAL_TEST_BASE.test(base)) {
    throw new LlmError('not_configured');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    provider: 'gemini',
    model: options.model,
    pricing: options.pricing,
    async generate(request: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/models/${options.model}:generateContent`, {
          method: 'POST',
          redirect: 'error',
          credentials: 'omit',
          signal,
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': options.apiKey,
            'User-Agent': options.userAgent ?? 'BlueDotAtlas-ScriptStudio/0.1',
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: request.system }] },
            contents: [{ role: 'user', parts: [{ text: request.user }] }],
            generationConfig: {
              temperature: request.temperature,
              maxOutputTokens: request.maxOutputTokens,
              thinkingConfig: { thinkingBudget: request.thinkingBudget },
              ...(request.json ? { responseMimeType: 'application/json' } : {}),
            },
          }),
        });
      } catch {
        throw new LlmError(signal.aborted ? 'timeout' : 'unreachable');
      }
      if (!response.ok) {
        await response.body?.cancel();
        const s = response.status;
        if (s === 400) throw new LlmError('invalid_request', { status: s });
        if (s === 401 || s === 403) throw new LlmError('unauthorized', { status: s });
        if (s === 429) throw new LlmError('rate_limited', { status: s });
        throw new LlmError('upstream_error', { status: s });
      }
      let body: GeminiAnswer;
      try {
        const text = await response.text();
        if (text.length > 2_000_000) throw new Error('too large');
        body = JSON.parse(text) as GeminiAnswer;
      } catch {
        throw new LlmError('unexpected_response');
      }
      if (body.promptFeedback?.blockReason) throw new LlmError('blocked_content');
      const candidate = body.candidates?.[0];
      const finishReason = candidate?.finishReason ?? 'UNKNOWN';
      if (
        ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(finishReason)
      )
        throw new LlmError('blocked_content');
      if (finishReason === 'MAX_TOKENS') throw new LlmError('truncated');
      const text = (candidate?.content?.parts ?? [])
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('');
      if (!text.trim()) throw new LlmError('unexpected_response');
      const u = body.usageMetadata ?? {};
      return {
        text,
        modelVersion:
          typeof body.modelVersion === 'string' ? body.modelVersion.slice(0, 120) : options.model,
        usage: {
          inputTokens: num(u.promptTokenCount),
          outputTokens: num(u.candidatesTokenCount),
          thinkingTokens: num(u.thoughtsTokenCount),
        },
        finishReason,
      };
    },
  };
}
