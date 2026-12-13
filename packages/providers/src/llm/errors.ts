// Roadmap 113: typed LLM errors. Messages are fixed per code and never contain a key, a
// prompt or a response body, so they can be shown and logged as they are.
export const llmErrorCodes = [
  'disabled',
  'not_configured',
  'invalid_request',
  'unauthorized',
  'rate_limited',
  'quota_exhausted',
  'timeout',
  'unreachable',
  'upstream_error',
  'blocked_content',
  'truncated',
  'unexpected_response',
  'approval_required',
  'budget_exceeded',
] as const;
export type LlmErrorCode = (typeof llmErrorCodes)[number];

export const LLM_ERROR_MESSAGES: Record<LlmErrorCode, string> = {
  disabled: 'Text generation is switched off.',
  not_configured: 'The text model needs an API key that is not configured.',
  invalid_request: 'The model refused the request as invalid.',
  unauthorized: 'The model provider refused the API key.',
  rate_limited: 'The model provider asks to slow down; try again later.',
  quota_exhausted: 'The model provider quota is used up.',
  timeout: 'The model did not answer in time.',
  unreachable: 'The model provider could not be reached.',
  upstream_error: 'The model provider answered with an error.',
  blocked_content: 'The model provider blocked the request or the answer.',
  truncated: 'The answer hit the output limit and is incomplete.',
  unexpected_response: 'The model answered in an unexpected format.',
  approval_required: 'The estimated cost of this job needs an explicit approval.',
  budget_exceeded: 'The monthly AI budget does not cover this job.',
};

/** Temporary problems that may be retried. */
export const TRANSIENT_LLM_ERRORS: ReadonlySet<LlmErrorCode> = new Set([
  'rate_limited',
  'timeout',
  'unreachable',
  'upstream_error',
]);

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly status: number | undefined;
  constructor(code: LlmErrorCode, extra: { status?: number } = {}) {
    super(LLM_ERROR_MESSAGES[code]);
    this.name = 'LlmError';
    this.code = code;
    this.status = extra.status;
  }
}
