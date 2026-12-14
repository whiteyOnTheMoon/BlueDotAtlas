import { UPLOAD_FORMATS, type UploadFormat } from './media-upload.js';

/**
 * Roadmap 105 (DEC-155): the local media cache. Provider files are fetched by the `media-fetch`
 * service (internet, no ffmpeg) into temp/fetch/<uuid>.bin with length and hash checks; the
 * `media` worker (ffmpeg, no internet) checks them like an upload (103) and publishes
 * cache/media/<sha256>.<ext>. One file per SHA-256: an asset already cached is reused, the
 * same bytes for another asset are stored once. Files approved for a project are referenced
 * and never expire; the rest expire after a while unused. A missing or changed file sends the
 * entry back to the fetch queue (bounded retries).
 */
export const MEDIA_CACHE_VERSION = 'media-cache-105-v1';

export const mediaCacheStatuses = [
  'requested',
  'downloaded',
  'ready',
  'failed',
  'expired',
] as const;
export type MediaCacheStatus = (typeof mediaCacheStatuses)[number];

export const mediaCacheReasons = [
  'provider_error',
  'provider_not_found',
  'rate_limited',
  'too_large',
  'empty_file',
  'unsupported_format',
  'hash_mismatch',
  'probe_failed',
  'decode_errors',
  'file_missing',
  'file_changed',
  'attempts_exhausted',
] as const;
export type MediaCacheReason = (typeof mediaCacheReasons)[number];

export const MEDIA_CACHE_REASON_LABELS: Record<MediaCacheReason, string> = {
  provider_error: 'The provider could not deliver the file',
  provider_not_found: 'The provider no longer has this file',
  rate_limited: 'The provider asked to slow down',
  too_large: 'The file is larger than the cache allows',
  empty_file: 'The provider sent an empty file',
  unsupported_format: 'The file type is not supported for the film',
  hash_mismatch: 'The file differs from the reviewed version (SHA-256)',
  probe_failed: 'The file could not be read as media',
  decode_errors: 'The file has decode errors',
  file_missing: 'The cached file was missing and is fetched again',
  file_changed: 'The cached file changed on disk and is fetched again',
  attempts_exhausted: 'Gave up after repeated failures',
};

/** Per file; the shared HTTP layer (098) enforces it while streaming. */
export const CACHE_MAX_BYTES = 500 * 1024 ** 2;
export const MAX_FETCH_ATTEMPTS = 3;
/** Wait before attempt n+1 (minutes). */
export const FETCH_BACKOFF_MINUTES = [5, 30, 120] as const;
/** Unreferenced ready files expire after this many days without use. */
export const UNREFERENCED_TTL_DAYS = 14;
/** Downloaded but unchecked files in temp/fetch are removed after this. */
export const FETCH_TEMP_TTL_HOURS = 24;

export function fetchBackoffMs(attempts: number) {
  const i = Math.min(Math.max(attempts, 1), FETCH_BACKOFF_MINUTES.length) - 1;
  return FETCH_BACKOFF_MINUTES[i]! * 60_000;
}

/** Transient provider problems are retried; the rest fail at once. */
export function isRetryable(reason: MediaCacheReason) {
  return (
    reason === 'provider_error' ||
    reason === 'rate_limited' ||
    reason === 'file_missing' ||
    reason === 'file_changed'
  );
}

/** Formats the cache accepts: the same safe set as own uploads (103). */
export function cacheKeyFor(sha256: string, format: UploadFormat) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('invalid sha256');
  return `cache/media/${sha256}.${UPLOAD_FORMATS[format].extension}`;
}

export const CACHE_KEY_PATTERN =
  /^cache\/media\/[0-9a-f]{64}\.(jpg|png|webp|mp4|mov|webm|wav|mp3)$/;
export const FETCH_KEY_PATTERN = /^temp\/fetch\/[0-9a-f-]{36}\.bin$/;
