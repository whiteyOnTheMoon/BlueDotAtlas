// Roadmap 098: one interface for every media provider (NASA, Pixabay, Commons, Pexels, own
// upload). Gallery (104), cache (105) and renderer depend on these types only, never on a
// concrete provider, so a provider can be switched off without touching them.
import type { LicenseKind, MediaKind } from '@bluedotatlas/core/media-assets';

export type MediaSearchQuery = {
  text: string;
  kinds?: readonly MediaKind[];
  page?: number;
  perPage?: number;
  /** Landscape footage for a 16:9 film by default. */
  orientation?: 'any' | 'landscape' | 'portrait';
  minWidth?: number;
};

export type MediaRendition = {
  /** Provider-specific id of this file (e.g. "orig", "large", "1080p"). */
  id: string;
  url: string;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  durationMs: number | null;
};

export type MediaPreview = {
  url: string;
  width: number | null;
  height: number | null;
  /** Short preview clip for videos, if the provider offers one. */
  videoUrl?: string | null;
};

/**
 * What the provider says about the rights. A HINT for the review (106), never a clearance:
 * the license record created from it is always `unreviewed` (014, DEC-128).
 */
export type ProviderLicenseInfo = {
  licenseKind: LicenseKind;
  licenseName: string | null;
  licenseVersion: string | null;
  licenseUrl: string | null;
  attributionRequired: boolean;
  attribution: string | null;
  /** Terms and caveats to check, e.g. "third-party material", "no endorsement implied". */
  notes: string[];
  /** Page where the reviewer reads the item's own terms. */
  evidenceUrl: string | null;
  /**
   * Signs of third-party material (another rights holder than the provider). Flagged items
   * get license kind `unknown`, so they cannot be cleared until the holder's terms are
   * documented (099, DEC-130).
   */
  thirdParty?: { flagged: boolean; holders: string[]; signals: string[] };
};

export type MediaCandidate = {
  provider: string;
  providerAssetId: string;
  kind: MediaKind;
  title: string;
  description: string | null;
  creator: string | null;
  /** The item's own page at the provider (origin, shown to the editor). */
  originUrl: string;
  publishedAt: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  preview: MediaPreview | null;
  tags: string[];
};

export type MediaDetails = MediaCandidate & {
  renditions: MediaRendition[];
  license: ProviderLicenseInfo;
};

export type MediaSearchPage = {
  provider: string;
  candidates: MediaCandidate[];
  page: number;
  perPage: number;
  total: number | null;
  hasMore: boolean;
};

export type QuotaInfo = {
  provider: string;
  /** Requests left in the current window and its size, when the provider reports them. */
  remaining: number | null;
  limit: number | null;
  resetsAt: string | null;
  note: string;
};

export type DownloadResult = {
  provider: string;
  renditionId: string;
  url: string;
  mimeType: string | null;
  sizeBytes: number;
  sha256: string;
};

/** Receives the file in chunks; 105 writes them into the cache's quarantine. */
export type ByteSink = (chunk: Uint8Array) => void | Promise<void>;

export type ProviderContext = {
  fetchImpl: typeof fetch;
  /** Value of the provider's key variable, or null; never logged or returned. */
  key: string | null;
  timeoutMs: number;
  userAgent: string;
};

export type MediaOperation =
  'search' | 'details' | 'licenseInfo' | 'preview' | 'download' | 'quota';

export type MediaProviderAdapter = {
  id: string;
  name: string;
  kinds: readonly MediaKind[];
  /** Optional providers (e.g. Pexels) are never needed for a core function. */
  optional: boolean;
  /** Only these https hosts are contacted (API, previews, downloads). */
  hosts: readonly string[];
  /** Server environment variable holding the key (`BDA_MEDIA_…`), or null. */
  keyVariable: string | null;
  termsUrl: string;
  termsSummary: string;
  /** Date the terms were last checked (YYYY-MM-DD); 099–102 fill it per provider. */
  termsCheckedOn: string;
  search(query: MediaSearchQuery, ctx: ProviderContext): Promise<MediaSearchPage>;
  details(providerAssetId: string, ctx: ProviderContext): Promise<MediaDetails>;
  /** Defaults to `details(...).license`. */
  licenseInfo?(providerAssetId: string, ctx: ProviderContext): Promise<ProviderLicenseInfo>;
  /** Defaults to the candidate's preview. */
  preview?(providerAssetId: string, ctx: ProviderContext): Promise<MediaPreview | null>;
  /** Defaults to the shared bounded download of a rendition from `details`. */
  download?(
    providerAssetId: string,
    renditionId: string,
    sink: ByteSink,
    ctx: ProviderContext,
  ): Promise<DownloadResult>;
  quota?(ctx: ProviderContext): Promise<QuotaInfo>;
};
