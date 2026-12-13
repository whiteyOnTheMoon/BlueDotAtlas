// Roadmap 098: the media provider registry. Providers are switched on and off by
// configuration only (`BDA_MEDIA_PROVIDERS_DISABLED=pexels,pixabay`); a provider that needs a
// key without one is "not configured". Searching all providers never fails because one is
// off, missing or broken: its status is reported next to the results of the others.
import { MediaProviderError, type MediaErrorCode } from './errors.js';
import { downloadToSink, MEDIA_HTTP_DEFAULTS } from './http.js';
import type {
  ByteSink,
  DownloadResult,
  MediaCandidate,
  MediaDetails,
  MediaOperation,
  MediaPreview,
  MediaProviderAdapter,
  MediaSearchQuery,
  ProviderContext,
  ProviderLicenseInfo,
  QuotaInfo,
} from './types.js';

export type ProviderStatus = 'enabled' | 'disabled' | 'not_configured';

export type ProviderInfo = {
  id: string;
  name: string;
  kinds: readonly string[];
  optional: boolean;
  status: ProviderStatus;
  operations: MediaOperation[];
  termsUrl: string;
  termsSummary: string;
  termsCheckedOn: string;
};

export type RegistryOptions = {
  /** Environment to read the switch and the keys from (defaults to process.env). */
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  userAgent?: string;
};

export type ProviderOutcome =
  | { provider: string; status: 'ok'; count: number; total: number | null; hasMore: boolean }
  | { provider: string; status: 'disabled' | 'not_configured' | 'skipped' }
  | { provider: string; status: 'error'; error: ReturnType<MediaProviderError['toJSON']> };

export type CombinedSearch = {
  query: { text: string; kinds: readonly string[] };
  candidates: MediaCandidate[];
  providers: ProviderOutcome[];
};

const PROVIDER_ID = /^[a-z][a-z0-9_]{1,39}$/;
const KEY_VARIABLE = /^BDA_MEDIA_[A-Z0-9]+(_[A-Z0-9]+)*$/;
const ALL_KINDS = ['image', 'video', 'audio', 'graphic'] as const;

function operations(a: MediaProviderAdapter): MediaOperation[] {
  // search, details, licenseInfo, preview and download are always available (defaults).
  return [
    'search',
    'details',
    'licenseInfo',
    'preview',
    'download',
    ...(a.quota ? ['quota' as const] : []),
  ];
}

export function validateQuery(provider: string, q: MediaSearchQuery): Required<MediaSearchQuery> {
  const text = typeof q.text === 'string' ? q.text.trim().replace(/\s+/g, ' ') : '';
  const page = q.page ?? 1;
  const perPage = q.perPage ?? 24;
  if (
    text.length < 2 ||
    text.length > 200 ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 50 ||
    !Number.isInteger(perPage) ||
    perPage < 1 ||
    perPage > 50 ||
    (q.minWidth !== undefined &&
      (!Number.isInteger(q.minWidth) || q.minWidth < 0 || q.minWidth > 10_000)) ||
    (q.kinds !== undefined && (!q.kinds.length || q.kinds.some((k) => !ALL_KINDS.includes(k))))
  ) {
    throw new MediaProviderError(provider, 'invalid_query');
  }
  return {
    text,
    kinds: q.kinds ?? ALL_KINDS,
    page,
    perPage,
    orientation: q.orientation ?? 'landscape',
    minWidth: q.minWidth ?? 0,
  };
}

export class MediaRegistry {
  readonly #adapters = new Map<string, MediaProviderAdapter>();
  readonly #env: Record<string, string | undefined>;
  readonly #disabled: Set<string>;
  readonly #ctx: Omit<ProviderContext, 'key'>;

  constructor(adapters: readonly MediaProviderAdapter[], options: RegistryOptions = {}) {
    for (const a of adapters) {
      if (!PROVIDER_ID.test(a.id)) throw new Error('Invalid media provider id');
      if (a.keyVariable !== null && !KEY_VARIABLE.test(a.keyVariable)) {
        throw new Error('Media provider key variables are named BDA_MEDIA_…');
      }
      if (!a.hosts.length) throw new Error('A media provider needs at least one host');
      if (this.#adapters.has(a.id)) throw new Error('Duplicate media provider');
      this.#adapters.set(a.id, a);
    }
    this.#env = options.env ?? process.env;
    this.#disabled = new Set(
      (this.#env.BDA_MEDIA_PROVIDERS_DISABLED ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    this.#ctx = {
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.timeoutMs ?? MEDIA_HTTP_DEFAULTS.timeoutMs,
      userAgent: options.userAgent ?? MEDIA_HTTP_DEFAULTS.userAgent,
    };
  }

  status(id: string): ProviderStatus {
    const a = this.#adapters.get(id);
    if (!a) throw new MediaProviderError(id, 'not_found');
    if (this.#disabled.has(id)) return 'disabled';
    if (a.keyVariable && !this.#env[a.keyVariable]) return 'not_configured';
    return 'enabled';
  }

  /** All registered providers with their status; never exposes a key. */
  list(): ProviderInfo[] {
    return [...this.#adapters.values()].map((a) => ({
      id: a.id,
      name: a.name,
      kinds: a.kinds,
      optional: a.optional,
      status: this.status(a.id),
      operations: operations(a),
      termsUrl: a.termsUrl,
      termsSummary: a.termsSummary,
      termsCheckedOn: a.termsCheckedOn,
    }));
  }

  enabled(): string[] {
    return [...this.#adapters.keys()].filter((id) => this.status(id) === 'enabled');
  }

  /** The adapter and its context, or a typed error when it is off or unknown. */
  #use(id: string): { adapter: MediaProviderAdapter; ctx: ProviderContext } {
    const status = this.status(id);
    if (status !== 'enabled') throw new MediaProviderError(id, status as MediaErrorCode);
    const adapter = this.#adapters.get(id)!;
    return {
      adapter,
      ctx: {
        ...this.#ctx,
        key: adapter.keyVariable ? (this.#env[adapter.keyVariable] ?? null) : null,
      },
    };
  }

  async #call<T>(id: string, work: (a: MediaProviderAdapter, ctx: ProviderContext) => Promise<T>) {
    const { adapter, ctx } = this.#use(id);
    try {
      return await work(adapter, ctx);
    } catch (error) {
      if (error instanceof MediaProviderError) throw error;
      // Adapter bugs and parse errors become a typed, safe error.
      throw new MediaProviderError(id, 'unexpected_response');
    }
  }

  search(id: string, query: MediaSearchQuery) {
    const q = validateQuery(id, query);
    return this.#call(id, async (a, ctx) => {
      const kinds = q.kinds.filter((k) => a.kinds.includes(k));
      if (!kinds.length) throw new MediaProviderError(id, 'unsupported');
      const page = await a.search({ ...q, kinds }, ctx);
      // Never trust a provider to filter: drop foreign or unrequested items.
      return {
        ...page,
        provider: id,
        candidates: page.candidates.filter((c) => c.provider === id && kinds.includes(c.kind)),
      };
    });
  }

  details(id: string, providerAssetId: string): Promise<MediaDetails> {
    return this.#call(id, (a, ctx) => a.details(providerAssetId, ctx));
  }

  licenseInfo(id: string, providerAssetId: string): Promise<ProviderLicenseInfo> {
    return this.#call(id, async (a, ctx) =>
      a.licenseInfo
        ? a.licenseInfo(providerAssetId, ctx)
        : (await a.details(providerAssetId, ctx)).license,
    );
  }

  preview(id: string, providerAssetId: string): Promise<MediaPreview | null> {
    return this.#call(id, async (a, ctx) =>
      a.preview ? a.preview(providerAssetId, ctx) : (await a.details(providerAssetId, ctx)).preview,
    );
  }

  download(
    id: string,
    providerAssetId: string,
    renditionId: string,
    sink: ByteSink,
    maxBytes?: number,
  ): Promise<DownloadResult> {
    return this.#call(id, async (a, ctx) => {
      if (a.download) return a.download(providerAssetId, renditionId, sink, ctx);
      const details = await a.details(providerAssetId, ctx);
      const rendition = details.renditions.find((r) => r.id === renditionId);
      if (!rendition) throw new MediaProviderError(id, 'not_found');
      return downloadToSink(id, renditionId, rendition.url, sink, ctx, {
        hosts: a.hosts,
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      });
    });
  }

  quota(id: string): Promise<QuotaInfo> {
    return this.#call(id, async (a, ctx) => {
      if (!a.quota) throw new MediaProviderError(id, 'unsupported');
      return a.quota(ctx);
    });
  }

  /**
   * Search every enabled provider in parallel (or the listed ones). Off, unconfigured or
   * failing providers are reported in `providers` and do not affect the others.
   */
  async searchAll(query: MediaSearchQuery, only?: readonly string[]): Promise<CombinedSearch> {
    const q = validateQuery('registry', query);
    const ids = [...this.#adapters.keys()].filter((id) => !only || only.includes(id));
    const outcomes = await Promise.all(
      ids.map(async (id): Promise<[ProviderOutcome, MediaCandidate[]]> => {
        const status = this.status(id);
        if (status !== 'enabled') return [{ provider: id, status }, []];
        if (!q.kinds.some((k) => this.#adapters.get(id)!.kinds.includes(k))) {
          return [{ provider: id, status: 'skipped' }, []];
        }
        try {
          const page = await this.search(id, q);
          return [
            {
              provider: id,
              status: 'ok',
              count: page.candidates.length,
              total: page.total,
              hasMore: page.hasMore,
            },
            page.candidates,
          ];
        } catch (error) {
          const e =
            error instanceof MediaProviderError
              ? error
              : new MediaProviderError(id, 'unexpected_response');
          return [{ provider: id, status: 'error', error: e.toJSON() }, []];
        }
      }),
    );
    // Interleave providers so no single provider dominates the first screen.
    const lists = outcomes.map(([, c]) => c);
    const candidates: MediaCandidate[] = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) {
      for (const l of lists) if (i < l.length) candidates.push(l[i]!);
    }
    return {
      query: { text: q.text, kinds: q.kinds },
      candidates,
      providers: outcomes.map(([o]) => o),
    };
  }
}
