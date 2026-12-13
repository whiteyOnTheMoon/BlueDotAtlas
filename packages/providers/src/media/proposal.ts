// Roadmap 098: turning a provider item into the 097 records. The asset is the provider's
// technical facts; the license record is ALWAYS `unreviewed`: a provider's license field is a
// hint for the review (106), never a clearance (014, DEC-128).
import type { MediaDetails, ProviderLicenseInfo } from './types.js';

const clip = (s: string | null, max: number) =>
  s === null ? null : s.trim().slice(0, max) || null;

/** Input for `parseMediaAssetInput` (097); the SHA-256 is added after the download (105). */
export function assetInputFrom(
  d: MediaDetails,
  rendition?: { mimeType: string | null; sizeBytes: number | null },
) {
  const still = d.kind === 'image' || d.kind === 'graphic';
  const audio = d.kind === 'audio';
  const mime = rendition?.mimeType ?? null;
  const family = d.kind === 'video' ? 'video/' : audio ? 'audio/' : 'image/';
  return {
    provider: d.provider,
    providerAssetId: d.providerAssetId,
    kind: d.kind,
    title: clip(d.title, 300) ?? d.providerAssetId,
    originUrl: d.originUrl,
    creator: clip(d.creator, 300),
    mimeType: mime && mime.startsWith(family) ? mime : null,
    fileSha256: null,
    sizeBytes: rendition?.sizeBytes ?? null,
    durationMs: still ? null : d.durationMs,
    width: audio || d.width === null || d.height === null ? null : d.width,
    height: audio || d.width === null || d.height === null ? null : d.height,
  };
}

/** Input for `parseAssetLicenseInput` (097): the provider's hint, recorded as unreviewed. */
export function licenseProposalFrom(provider: string, info: ProviderLicenseInfo) {
  const notes = info.notes.length ? ' Notes: ' + info.notes.join('; ') : '';
  return {
    status: 'unreviewed' as const,
    licenseKind: info.licenseKind,
    licenseName: clip(info.licenseName, 200),
    licenseVersion: clip(info.licenseVersion, 40),
    licenseUrl: info.licenseUrl ?? info.evidenceUrl,
    licenseText: null,
    attributionRequired: info.attributionRequired,
    attribution: clip(info.attribution, 500),
    conditions: null,
    usageContexts: [],
    checkedAt: null,
    expiresAt: null,
    reason:
      `Imported from ${provider}; provider license information, not yet reviewed.${notes}`.slice(
        0,
        1000,
      ),
  };
}
