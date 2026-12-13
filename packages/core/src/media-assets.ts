import { z } from 'zod';
import { assetRightsStatuses } from './status.js';

/**
 * Roadmap 097: media assets and their rights chain (rights matrix 014, DEC-030).
 *
 * A MediaAsset describes one file from one provider (origin, creator, type, length,
 * resolution, SHA-256). Its rights live in AssetLicense records: each review is a new,
 * immutable revision; the newest one counts. `rightsGate` decides whether an asset may be
 * used in a given context. It is fail-closed: no license, an unreviewed or blocked status,
 * missing documentation, another file version, an uncovered context or an expired license
 * all block. Free, public or downloadable never means usable (014).
 */
export const MEDIA_ASSETS_VERSION = 'media-assets-097-v1';

export const mediaKinds = ['image', 'video', 'audio', 'graphic'] as const;
export type MediaKind = (typeof mediaKinds)[number];

/** Scene schema v1 asset kind for a media kind (the renderer's vocabulary). */
export const SCENE_KIND: Record<MediaKind, 'still' | 'footage' | 'music' | 'graphic'> = {
  image: 'still',
  video: 'footage',
  audio: 'music',
  graphic: 'graphic',
};

export type RightsStatus = (typeof assetRightsStatuses)[number];

/** Where an asset is going to be used (014: status holds per asset, version and context). */
export const usageContexts = [
  'internal_preview',
  'film',
  'thumbnail',
  'website',
  'video_platform',
  'monetized',
] as const;
export type UsageContext = (typeof usageContexts)[number];

export const USAGE_CONTEXT_LABELS: Record<UsageContext, string> = {
  internal_preview: 'Internal preview',
  film: 'Film scene',
  thumbnail: 'Thumbnail',
  website: 'Website',
  video_platform: 'Video platform (manual upload)',
  monetized: 'Monetised use',
};

/** Legal basis of a license record; `unknown` can never be cleared. */
export const licenseKinds = [
  'unknown',
  'public_domain',
  'government_work',
  'cc0',
  'cc_by',
  'cc_by_sa',
  'cc_by_nc',
  'cc_by_nd',
  'cc_by_nc_sa',
  'cc_by_nc_nd',
  'provider_license',
  'own_work',
  'written_permission',
] as const;
export type LicenseKind = (typeof licenseKinds)[number];

export const PROVIDER_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase hex SHA-256');
const httpUrl = z
  .string()
  .max(2048)
  .regex(/^https?:\/\/[^\s]+$/, 'http(s) URL');
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => s.trim().length > 0, 'not blank');
const positiveInt = (max: number) => z.number().int().positive().max(max);
const isoDate = z.iso.datetime({ offset: true });

const mimeType = z.string().regex(/^(image|video|audio)\/[a-z0-9.+-]{1,60}$/, 'mime type');

const assetFields = {
  provider: z.string().regex(PROVIDER_PATTERN, 'provider id'),
  providerAssetId: text(300),
  kind: z.enum(mediaKinds),
  title: text(300),
  originUrl: httpUrl,
  creator: text(300).nullable().default(null),
  mimeType: mimeType.nullable().default(null),
  fileSha256: sha256.nullable().default(null),
  sizeBytes: positiveInt(Number.MAX_SAFE_INTEGER).nullable().default(null),
  durationMs: positiveInt(24 * 3_600_000)
    .nullable()
    .default(null),
  width: positiveInt(20_000).nullable().default(null),
  height: positiveInt(20_000).nullable().default(null),
};

const MediaAssetInput = z
  .strictObject(assetFields)
  .superRefine((v, ctx) => technicalProblems(v).forEach((p) => ctx.addIssue(p)));

const PATCHABLE = [
  'title',
  'creator',
  'mimeType',
  'fileSha256',
  'sizeBytes',
  'durationMs',
  'width',
  'height',
] as const;
const MediaAssetPatch = z
  .strictObject({
    title: text(300).optional(),
    creator: text(300).nullable().optional(),
    mimeType: mimeType.nullable().optional(),
    fileSha256: sha256.nullable().optional(),
    sizeBytes: positiveInt(Number.MAX_SAFE_INTEGER).nullable().optional(),
    durationMs: positiveInt(24 * 3_600_000)
      .nullable()
      .optional(),
    width: positiveInt(20_000).nullable().optional(),
    height: positiveInt(20_000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'empty patch', path: ['patch'] });

const AssetLicenseInput = z
  .strictObject({
    status: z.enum(assetRightsStatuses),
    licenseKind: z.enum(licenseKinds),
    licenseName: text(200).nullable().default(null),
    licenseVersion: text(40).nullable().default(null),
    licenseUrl: httpUrl.nullable().default(null),
    licenseText: text(4000).nullable().default(null),
    attributionRequired: z.boolean().default(false),
    attribution: text(500).nullable().default(null),
    conditions: text(1000).nullable().default(null),
    usageContexts: z
      .array(z.enum(usageContexts))
      .max(usageContexts.length)
      .refine((xs) => new Set(xs).size === xs.length, 'no duplicates')
      .default([]),
    checkedAt: isoDate.nullable().default(null),
    expiresAt: isoDate.nullable().default(null),
    reason: text(1000),
  })
  .superRefine((v, ctx) => {
    for (const code of documentationGaps(v)) {
      ctx.addIssue({ code: 'custom', message: code, path: [GAP_FIELD[code]] });
    }
    if (v.expiresAt && v.checkedAt && Date.parse(v.expiresAt) <= Date.parse(v.checkedAt)) {
      ctx.addIssue({ code: 'custom', message: 'expires before check', path: ['expiresAt'] });
    }
  });

export type MediaAssetInput = z.infer<typeof MediaAssetInput>;
export type MediaAssetPatch = z.infer<typeof MediaAssetPatch>;
export type AssetLicenseInput = z.infer<typeof AssetLicenseInput>;

export class MediaValidationError extends Error {
  constructor(readonly fields: string[]) {
    super('Invalid media input: ' + fields.join(', '));
    this.name = 'MediaValidationError';
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = [
    ...new Set(result.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'body'))),
  ];
  throw new MediaValidationError(fields.sort());
}

export const parseMediaAssetInput = (value: unknown) => parse(MediaAssetInput, value);
export const parseMediaAssetPatch = (value: unknown) => parse(MediaAssetPatch, value);
export const parseAssetLicenseInput = (value: unknown) => parse(AssetLicenseInput, value);
export const MEDIA_ASSET_PATCHABLE: readonly string[] = PATCHABLE;

type Technical = Pick<MediaAssetInput, 'kind' | 'mimeType' | 'durationMs' | 'width' | 'height'>;

/** Type, length and resolution must fit together (a still has no length, a clip has one). */
export function technicalProblems(v: Technical) {
  const issues: { code: 'custom'; message: string; path: string[] }[] = [];
  const add = (path: string, message: string) =>
    issues.push({ code: 'custom', message, path: [path] });
  const family = v.mimeType?.split('/')[0];
  const expected = v.kind === 'video' ? 'video' : v.kind === 'audio' ? 'audio' : 'image';
  if (family && family !== expected) add('mimeType', `a ${v.kind} needs ${expected}/*`);
  if ((v.kind === 'image' || v.kind === 'graphic') && v.durationMs !== null)
    add('durationMs', 'a still has no length');
  if (v.kind === 'audio' && (v.width !== null || v.height !== null))
    add('width', 'audio has no resolution');
  if ((v.width === null) !== (v.height === null)) add('height', 'width and height go together');
  return issues;
}

export type DocumentationGap =
  | 'license_unknown'
  | 'license_name_missing'
  | 'license_evidence_missing'
  | 'checked_at_missing'
  | 'usage_context_missing'
  | 'attribution_missing';

const GAP_FIELD: Record<DocumentationGap, string> = {
  license_unknown: 'licenseKind',
  license_name_missing: 'licenseName',
  license_evidence_missing: 'licenseUrl',
  checked_at_missing: 'checkedAt',
  usage_context_missing: 'usageContexts',
  attribution_missing: 'attribution',
};

type LicenseDocs = Pick<
  AssetLicenseInput,
  | 'status'
  | 'licenseKind'
  | 'licenseName'
  | 'licenseUrl'
  | 'licenseText'
  | 'attributionRequired'
  | 'attribution'
  | 'usageContexts'
  | 'checkedAt'
>;

/** What a `cleared` record must document (014 minimal record). Other statuses need a reason only. */
export function documentationGaps(l: LicenseDocs): DocumentationGap[] {
  if (l.status !== 'cleared') return [];
  const gaps: DocumentationGap[] = [];
  if (l.licenseKind === 'unknown') gaps.push('license_unknown');
  if (!l.licenseName) gaps.push('license_name_missing');
  if (!l.licenseUrl && !l.licenseText) gaps.push('license_evidence_missing');
  if (!l.checkedAt) gaps.push('checked_at_missing');
  if (!l.usageContexts.length) gaps.push('usage_context_missing');
  if (l.attributionRequired && !l.attribution) gaps.push('attribution_missing');
  return gaps;
}

export type GateAsset = { fileSha256: string | null };
export type GateLicense = LicenseDocs & {
  fileSha256: string | null;
  expiresAt: string | null;
};

export type GateReason =
  | 'no_license'
  | 'unreviewed'
  | 'blocked'
  | 'rejected'
  | 'no_file_hash'
  | 'other_file_version'
  | 'context_not_covered'
  | 'expired'
  | DocumentationGap;

export const GATE_REASON_LABELS: Record<GateReason, string> = {
  no_license: 'No documented rights status',
  unreviewed: 'Rights not reviewed yet',
  blocked: 'Rights blocked',
  rejected: 'Use rejected',
  no_file_hash: 'File version unknown (no SHA-256)',
  other_file_version: 'The license covers another file version',
  context_not_covered: 'This use is not covered',
  expired: 'License expired',
  license_unknown: 'License basis unknown',
  license_name_missing: 'License name missing',
  license_evidence_missing: 'No license link or text',
  checked_at_missing: 'No check date',
  usage_context_missing: 'No covered use',
  attribution_missing: 'Required credit missing',
};

export type RightsGate = {
  version: string;
  context: UsageContext;
  usable: boolean;
  /** Effective status: `cleared` only when usable in this context. */
  status: RightsStatus;
  reasons: GateReason[];
  /** Credit line to show when the asset is used (null if none is required or known). */
  credit: string | null;
};

/** May this asset be used in this context? Fail-closed; every reason is listed. */
export function rightsGate(
  asset: GateAsset,
  license: GateLicense | null,
  context: UsageContext,
  now = new Date(),
): RightsGate {
  const reasons: GateReason[] = [];
  if (!license) reasons.push('no_license');
  else {
    if (license.status !== 'cleared') reasons.push(license.status);
    reasons.push(...documentationGaps(license));
    if (license.status === 'cleared') {
      if (!asset.fileSha256) reasons.push('no_file_hash');
      else if (license.fileSha256 !== asset.fileSha256) reasons.push('other_file_version');
      if (!license.usageContexts.includes(context)) reasons.push('context_not_covered');
      if (license.expiresAt && Date.parse(license.expiresAt) <= now.getTime())
        reasons.push('expired');
    }
  }
  const usable = reasons.length === 0;
  const status: RightsStatus = usable
    ? 'cleared'
    : license?.status === 'rejected'
      ? 'rejected'
      : license?.status === 'unreviewed' || !license
        ? 'unreviewed'
        : 'blocked';
  return {
    version: MEDIA_ASSETS_VERSION,
    context,
    usable,
    status,
    reasons,
    credit: license?.attribution ?? null,
  };
}

/** The gate for every context, e.g. for the gallery and the asset detail. */
export function rightsOverview(asset: GateAsset, license: GateLicense | null, now = new Date()) {
  return Object.fromEntries(
    usageContexts.map((c) => [c, rightsGate(asset, license, c, now)]),
  ) as Record<UsageContext, RightsGate>;
}
