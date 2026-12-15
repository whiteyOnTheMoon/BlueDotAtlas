// Roadmap 098: typed media provider errors. Messages are fixed per code and never contain a
// key, a query or a response body, so they can be shown and logged as they are.
export const mediaErrorCodes = [
  'disabled',
  'not_configured',
  'unsupported',
  'invalid_query',
  'not_found',
  'unauthorized',
  'rate_limited',
  'quota_exhausted',
  'host_refused',
  'timeout',
  'unreachable',
  'http_error',
  'unexpected_response',
  'too_large',
] as const;
export type MediaErrorCode = (typeof mediaErrorCodes)[number];

export const MEDIA_ERROR_MESSAGES: Record<MediaErrorCode, string> = {
  disabled: 'The provider is switched off.',
  not_configured: 'The provider needs an API key that is not configured.',
  unsupported: 'The provider does not offer this operation.',
  invalid_query: 'The search request is not valid for this provider.',
  not_found: 'The provider has no such item.',
  unauthorized: 'The provider refused the API key.',
  rate_limited: 'The provider asks to slow down; try again later.',
  quota_exhausted: 'The provider quota is used up.',
  host_refused: 'The address is not on the provider host list.',
  timeout: 'The provider did not answer in time.',
  unreachable: 'The provider could not be reached.',
  http_error: 'The provider answered with an error.',
  unexpected_response: 'The provider answered in an unexpected format.',
  too_large: 'The response or file exceeds the size limit.',
};

/** Temporary problems: the gallery shows them and may retry later. */
export const TRANSIENT_ERRORS: ReadonlySet<MediaErrorCode> = new Set([
  'rate_limited',
  'timeout',
  'unreachable',
  'http_error',
]);

export class MediaProviderError extends Error {
  readonly provider: string;
  readonly code: MediaErrorCode;
  readonly status: number | undefined;
  readonly retryAfterSeconds: number | undefined;
  /** The provider's own error code from an answer body (e.g. a MediaWiki API code). */
  readonly apiCode: string | undefined;
  constructor(
    provider: string,
    code: MediaErrorCode,
    extra: { status?: number; retryAfterSeconds?: number; apiCode?: string } = {},
  ) {
    super(`${provider}: ${MEDIA_ERROR_MESSAGES[code]}`);
    this.name = 'MediaProviderError';
    this.provider = provider;
    this.code = code;
    this.status = extra.status;
    this.retryAfterSeconds = extra.retryAfterSeconds;
    this.apiCode = extra.apiCode;
  }
  get transient() {
    return TRANSIENT_ERRORS.has(this.code);
  }
  /** Safe, serialisable form (API answers, logs). */
  toJSON() {
    return {
      provider: this.provider,
      code: this.code,
      message: MEDIA_ERROR_MESSAGES[this.code],
      ...(this.status !== undefined ? { status: this.status } : {}),
      ...(this.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: this.retryAfterSeconds }
        : {}),
      ...(this.apiCode !== undefined ? { apiCode: this.apiCode } : {}),
      transient: this.transient,
    };
  }
}
