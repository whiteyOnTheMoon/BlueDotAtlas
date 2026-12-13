// Roadmap 075: the news source model. Pure validation, shared by the database
// service, the API and (076) the source management UI.
//
// A source never stores a secret. An API source points at a server-side secret
// by NAME only (`apiKeyRef`, e.g. `BDA_SOURCE_NASA_API_KEY`); the value lives in
// a private 0600 file on the server (030) and is read only by a server/worker
// adapter (082). Every DTO built here carries at most that name.

export const sourceKinds = ['rss', 'api'] as const;
export type SourceKind = (typeof sourceKinds)[number];

export const SOURCE_NAME_MAX = 120;
export const SOURCE_URL_MAX = 2048;
export const SOURCE_TERMS_MAX = 2000;
/** Polling bounds: not more often than every 15 minutes, at least once a week. */
export const SOURCE_INTERVAL_MIN = 15;
export const SOURCE_INTERVAL_MAX = 10080;
export const SOURCE_INTERVAL_DEFAULT = 360;

/**
 * A key reference is an upper-case name with the `BDA_SOURCE_` prefix, never a
 * value. The same pattern is enforced again by a database check.
 */
export const SOURCE_KEY_REF_PATTERN = /^BDA_SOURCE_[A-Z0-9]+(_[A-Z0-9]+)*$/;
export const SOURCE_KEY_REF_MAX = 64;

/** Query parameters that would put a credential into a stored URL. */
const CREDENTIAL_PARAMS =
  /^(api[-_]?key|apikey|key|token|access[-_]?token|auth|authorization|secret|client[-_]?secret|password|passwd|pwd|sig|signature)$/i;
const CONTROL = /[\u0000-\u001f\u007f]/;

// core has no DOM/Node typings; WHATWG URL exists in Node, browsers and workers.
type ParsedUrl = {
  protocol: string;
  hostname: string;
  username: string;
  password: string;
  hash: string;
  searchParams: { keys(): Iterable<string> };
  toString(): string;
};
const WhatwgUrl = (globalThis as unknown as { URL: new (input: string) => ParsedUrl }).URL;

export type SourceFieldError =
  | 'name'
  | 'kind'
  | 'baseUrl'
  | 'baseUrlCredential'
  | 'apiKeyRef'
  | 'apiKeyRefMissing'
  | 'fetchIntervalMinutes'
  | 'usageTerms'
  | 'active'
  | 'unknownField';

export class SourceValidationError extends Error {
  constructor(readonly fields: SourceFieldError[]) {
    super('Invalid source: ' + fields.join(', '));
    this.name = 'SourceValidationError';
  }
}

export type SourceInput = {
  name: string;
  kind: SourceKind;
  baseUrl: string;
  apiKeyRef: string | null;
  active: boolean;
  fetchIntervalMinutes: number;
  usageTerms: string;
};
export type SourcePatch = Partial<SourceInput>;

const FIELDS = [
  'name',
  'kind',
  'baseUrl',
  'apiKeyRef',
  'active',
  'fetchIntervalMinutes',
  'usageTerms',
] as const;

function cleanLine(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || CONTROL.test(text)) return null;
  return text;
}

function cleanTerms(value: unknown) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > SOURCE_TERMS_MAX) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  return text;
}

/**
 * Normalises a base URL: http(s) only, no user info, no fragment and no query
 * parameter that looks like a credential. Network reachability and private
 * address checks follow in 081 (SSRF protection) before any fetch.
 */
export function parseSourceUrl(value: unknown): { url: string } | { error: SourceFieldError } {
  if (typeof value !== 'string') return { error: 'baseUrl' };
  const raw = value.trim();
  if (!raw || raw.length > SOURCE_URL_MAX || CONTROL.test(raw) || /\s/.test(raw)) {
    return { error: 'baseUrl' };
  }
  let url: ParsedUrl;
  try {
    url = new WhatwgUrl(raw);
  } catch {
    return { error: 'baseUrl' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'baseUrl' };
  if (!url.hostname) return { error: 'baseUrl' };
  if (url.username || url.password) return { error: 'baseUrlCredential' };
  for (const name of url.searchParams.keys()) {
    if (CREDENTIAL_PARAMS.test(name)) return { error: 'baseUrlCredential' };
  }
  url.hash = '';
  return { url: url.toString() };
}

export function isSourceKeyRef(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= SOURCE_KEY_REF_MAX &&
    SOURCE_KEY_REF_PATTERN.test(value)
  );
}

/**
 * Validates a full source (create) or a patch (update). Unknown fields are
 * refused so that a stray `apiKey: "<value>"` can never slip through.
 * For a patch, `current` supplies the stored values for cross-field rules.
 */
export function parseSourceInput(value: unknown): SourceInput;
export function parseSourceInput(value: unknown, current: SourceInput): SourcePatch;
export function parseSourceInput(value: unknown, current?: SourceInput): SourceInput | SourcePatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SourceValidationError(['unknownField']);
  }
  const input = value as Record<string, unknown>;
  const errors = new Set<SourceFieldError>();
  for (const key of Object.keys(input)) {
    if (!(FIELDS as readonly string[]).includes(key)) errors.add('unknownField');
  }
  const has = (key: (typeof FIELDS)[number]) => Object.hasOwn(input, key);
  const patch = current !== undefined;
  const out: SourcePatch = {};

  if (has('name') || !patch) {
    const name = cleanLine(input.name, SOURCE_NAME_MAX);
    if (name) out.name = name;
    else errors.add('name');
  }
  if (has('kind') || !patch) {
    if ((sourceKinds as readonly unknown[]).includes(input.kind))
      out.kind = input.kind as SourceKind;
    else errors.add('kind');
  }
  if (has('baseUrl') || !patch) {
    const parsed = parseSourceUrl(input.baseUrl);
    if ('url' in parsed) out.baseUrl = parsed.url;
    else errors.add(parsed.error);
  }
  if (has('apiKeyRef')) {
    const ref = input.apiKeyRef;
    if (ref === null || ref === '') out.apiKeyRef = null;
    else if (isSourceKeyRef(typeof ref === 'string' ? ref.trim() : ref)) {
      out.apiKeyRef = (ref as string).trim();
    } else errors.add('apiKeyRef');
  } else if (!patch) out.apiKeyRef = null;
  if (has('active') || !patch) {
    if (!has('active')) out.active = false;
    else if (typeof input.active === 'boolean') out.active = input.active;
    else errors.add('active');
  }
  if (has('fetchIntervalMinutes') || !patch) {
    const minutes = has('fetchIntervalMinutes')
      ? input.fetchIntervalMinutes
      : SOURCE_INTERVAL_DEFAULT;
    if (
      typeof minutes === 'number' &&
      Number.isSafeInteger(minutes) &&
      minutes >= SOURCE_INTERVAL_MIN &&
      minutes <= SOURCE_INTERVAL_MAX
    ) {
      out.fetchIntervalMinutes = minutes;
    } else errors.add('fetchIntervalMinutes');
  }
  if (has('usageTerms') || !patch) {
    const terms = cleanTerms(input.usageTerms);
    if (terms) out.usageTerms = terms;
    else errors.add('usageTerms');
  }

  // An active API source needs a key reference. Public APIs without a key are
  // modelled as `rss` or get a reference once 082 can test them.
  const merged = { ...current, ...out };
  if (errors.size === 0 && merged.kind === 'api' && merged.active && !merged.apiKeyRef) {
    errors.add('apiKeyRefMissing');
  }
  if (errors.size) throw new SourceValidationError([...errors]);
  return patch ? out : (out as SourceInput);
}

export type SourceKeyStatus = 'none' | 'referenced';

/** What a list or detail view may show. There is deliberately no key value field. */
export type SourceDto = {
  id: string;
  name: string;
  kind: SourceKind;
  baseUrl: string;
  apiKey: { status: SourceKeyStatus; ref: string | null };
  active: boolean;
  fetchIntervalMinutes: number;
  usageTerms: string;
  lastSuccessAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SourceRow = {
  id: string;
  name: string;
  kind: SourceKind;
  baseUrl: string;
  apiKeyRef: string | null;
  active: boolean;
  fetchIntervalMinutes: number;
  usageTerms: string;
  lastSuccessAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Builds the public DTO field by field; nothing is spread from the row. */
export function sourceDto(row: SourceRow): SourceDto {
  const ref = isSourceKeyRef(row.apiKeyRef) ? row.apiKeyRef : null;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.baseUrl,
    apiKey: { status: ref ? 'referenced' : 'none', ref },
    active: row.active,
    fetchIntervalMinutes: row.fetchIntervalMinutes,
    usageTerms: row.usageTerms,
    lastSuccessAt: row.lastSuccessAt ? row.lastSuccessAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** When a source is next due, or null when it is inactive. */
export function nextSourceFetch(
  source: Pick<SourceDto, 'active' | 'fetchIntervalMinutes' | 'lastSuccessAt'>,
  now = new Date(),
): Date | null {
  if (!source.active) return null;
  if (!source.lastSuccessAt) return now;
  const due = Date.parse(source.lastSuccessAt) + source.fetchIntervalMinutes * 60_000;
  return new Date(Math.max(due, now.getTime()));
}

/** Roadmap 076: plain-language warnings for a source card. No network access. */
export const sourceWarningCodes = [
  'inactive',
  'api_key_missing',
  'insecure_http',
  'never_fetched',
  'overdue',
  'fetch_not_connected',
] as const;
export type SourceWarningCode = (typeof sourceWarningCodes)[number];
export type SourceWarning = {
  code: SourceWarningCode;
  level: 'info' | 'warning';
  message: string;
};

export function sourceWarnings(
  source: Pick<
    SourceDto,
    'kind' | 'baseUrl' | 'apiKey' | 'active' | 'fetchIntervalMinutes' | 'lastSuccessAt'
  >,
  now = new Date(),
  options: { liveTest?: boolean } = {},
): SourceWarning[] {
  const out: SourceWarning[] = [];
  if (!source.active) {
    out.push({
      code: 'inactive',
      level: 'info',
      message: 'Inactive: this source is not fetched and not offered to any video.',
    });
  }
  if (source.kind === 'api' && source.apiKey.status === 'none') {
    out.push({
      code: 'api_key_missing',
      level: 'warning',
      message:
        'No key reference: an API source can only be activated with the name of a server-side key (BDA_SOURCE_…).',
    });
  }
  if (source.baseUrl.startsWith('http://')) {
    out.push({
      code: 'insecure_http',
      level: 'warning',
      message:
        'Unencrypted http: prefer the https address of this feed if the publisher offers one.',
    });
  }
  if (source.active && !source.lastSuccessAt) {
    out.push({
      code: 'never_fetched',
      level: 'info',
      message: 'Not fetched yet: there is no successful fetch on record.',
    });
  } else if (
    source.active &&
    source.lastSuccessAt &&
    now.getTime() - Date.parse(source.lastSuccessAt) > 3 * source.fetchIntervalMinutes * 60_000
  ) {
    out.push({
      code: 'overdue',
      level: 'warning',
      message: 'Overdue: the last successful fetch is older than three fetch intervals.',
    });
  }
  if (options.liveTest) return out;
  out.push({
    code: 'fetch_not_connected',
    level: 'info',
    message:
      'No live test for this address: only RSS feeds and API sources of a vetted provider (082) are fetched; "Test" checks the configuration.',
  });
  return out;
}

/** Roadmap 083: outcome of one scheduled fetch of a source. */
export const fetchOutcomes = ['ok', 'not_modified', 'failed', 'skipped'] as const;
export type FetchOutcome = (typeof fetchOutcomes)[number];

export const FETCH_BACKOFF_MAX_MINUTES = 1440;

/**
 * Next due time after a fetch. Success: one interval. Failure: the interval doubled per
 * consecutive failure (up to 16x), at least the publisher's Retry-After, at most 24 h.
 */
export function nextFetchAfter(
  now: Date,
  intervalMinutes: number,
  outcome: FetchOutcome,
  failureCount: number,
  retryAfterSeconds?: number,
): Date {
  let minutes = intervalMinutes;
  if (outcome === 'failed') {
    const factor = 2 ** Math.min(Math.max(failureCount, 1), 4);
    minutes = Math.min(intervalMinutes * factor, FETCH_BACKOFF_MAX_MINUTES);
    if (retryAfterSeconds && retryAfterSeconds > 0) {
      minutes = Math.min(
        Math.max(minutes, Math.ceil(retryAfterSeconds / 60)),
        FETCH_BACKOFF_MAX_MINUTES,
      );
    }
    minutes = Math.max(minutes, intervalMinutes);
  }
  return new Date(now.getTime() + minutes * 60_000);
}

/** Roadmap 084: health of a source for /admin/sources. No network access. */
export const sourceHealthStates = ['ok', 'failing', 'overdue', 'never', 'inactive'] as const;
export type SourceHealthState = (typeof sourceHealthStates)[number];

export type SourceHealthInput = {
  active: boolean;
  fetchIntervalMinutes: number;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  failureCount: number;
};

/**
 * failing: the latest attempts failed (failure count > 0).
 * overdue: active, no failure recorded, but no success for three intervals (worker not running?).
 * never: active and never attempted. inactive: switched off. ok: otherwise.
 */
export function sourceHealthState(source: SourceHealthInput, now = new Date()): SourceHealthState {
  if (!source.active) return 'inactive';
  if (source.failureCount > 0) return 'failing';
  const reference = source.lastSuccessAt ?? source.lastAttemptAt;
  if (!reference) return 'never';
  if (now.getTime() - Date.parse(reference) > 3 * source.fetchIntervalMinutes * 60_000) {
    return 'overdue';
  }
  return source.lastSuccessAt ? 'ok' : 'never';
}

/** True when the newest successful fetch used another feed format than the one before. */
export function feedFormatChanged(
  runs: readonly { outcome: string; feedFormat: string | null }[],
): { from: string; to: string } | null {
  const formats = runs
    .filter((r) => r.outcome === 'ok' && r.feedFormat)
    .map((r) => r.feedFormat as string);
  const [latest, previous] = formats;
  return latest && previous && latest !== previous ? { from: previous, to: latest } : null;
}
