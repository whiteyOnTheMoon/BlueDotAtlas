// Roadmap 122: typed TTS errors. Fixed messages per code; never a key, text or audio.
export const ttsErrorCodes = [
  'disabled',
  'not_configured',
  'invalid_request',
  'unknown_voice',
  'unauthorized',
  'rate_limited',
  'timeout',
  'unreachable',
  'upstream_error',
  'blocked_content',
  'no_audio',
  'unexpected_response',
  'approval_required',
  'budget_exceeded',
] as const;
export type TtsErrorCode = (typeof ttsErrorCodes)[number];

export const TTS_ERROR_MESSAGES: Record<TtsErrorCode, string> = {
  disabled: 'Speech synthesis is switched off.',
  not_configured: 'The voice provider is not configured (key or prices missing).',
  invalid_request: 'The voice provider refused the request as invalid.',
  unknown_voice: 'This voice is not offered by the configured provider.',
  unauthorized: 'The voice provider refused the API key.',
  rate_limited: 'The voice provider asks to slow down; try again later.',
  timeout: 'The voice provider did not answer in time.',
  unreachable: 'The voice provider could not be reached.',
  upstream_error: 'The voice provider answered with an error.',
  blocked_content: 'The voice provider blocked the text.',
  no_audio: 'The voice provider answered without audio.',
  unexpected_response: 'The voice provider answered in an unexpected format.',
  approval_required: 'The estimated cost of this job needs an explicit approval.',
  budget_exceeded: 'The monthly AI budget does not cover this job.',
};

export const TRANSIENT_TTS_ERRORS: ReadonlySet<TtsErrorCode> = new Set([
  'rate_limited',
  'timeout',
  'unreachable',
  'upstream_error',
  'no_audio',
]);

export class TtsError extends Error {
  readonly code: TtsErrorCode;
  readonly status: number | undefined;
  constructor(code: TtsErrorCode, extra: { status?: number } = {}) {
    super(TTS_ERROR_MESSAGES[code]);
    this.name = 'TtsError';
    this.code = code;
    this.status = extra.status;
  }
}
