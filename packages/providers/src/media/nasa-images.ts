// Roadmap 099: NASA Image and Video Library (images.nasa.gov) as a media provider.
//
// Official API (no key): https://images-api.nasa.gov — /search, /asset/{nasa_id},
// /metadata/{nasa_id}; files on https://images-assets.nasa.gov. Terms checked on 13.12.2026 at
// https://www.nasa.gov/nasa-brand-center/images-and-media/ ("NASA Images and Media Usage
// Guidelines"):
// - NASA content generally is not subject to copyright in the United States; NASA should be
//   acknowledged as the source; use must not imply NASA endorsement.
// - NASA occasionally uses copyright-protected material of third parties; such items are marked
//   with the holder's name and NASA's use conveys no rights to others.
// - Commercial/promotional use: clearances may be needed for NASA logos or NASA employees; the
//   insignia, logotype and identifiers are protected by law.
// So every item is checked for third-party signs; flagged items are proposed with license kind
// `unknown` and stay blocked until the holder's terms are documented. Nothing is cleared here.
import { MediaProviderError } from './errors.js';
import { fetchProviderJson } from './http.js';
import type {
  MediaCandidate,
  MediaDetails,
  MediaProviderAdapter,
  MediaRendition,
  ProviderContext,
  ProviderLicenseInfo,
} from './types.js';

export const NASA_IMAGES_ID = 'nasa_images';
export const NASA_IMAGES_API = 'https://images-api.nasa.gov';
export const NASA_IMAGES_TERMS_URL = 'https://www.nasa.gov/nasa-brand-center/images-and-media/';
const HOSTS = ['images-api.nasa.gov', 'images-assets.nasa.gov'] as const;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

type NasaData = {
  nasa_id?: unknown;
  title?: unknown;
  description?: unknown;
  description_508?: unknown;
  media_type?: unknown;
  date_created?: unknown;
  center?: unknown;
  photographer?: unknown;
  secondary_creator?: unknown;
  keywords?: unknown;
  location?: unknown;
};
type NasaItem = {
  href?: unknown;
  data?: NasaData[];
  links?: { href?: unknown; rel?: unknown; render?: unknown; width?: unknown; height?: unknown }[];
};
type NasaCollection<T> = {
  collection?: {
    items?: T[];
    metadata?: { total_hits?: unknown };
    links?: { rel?: unknown; href?: unknown }[];
  };
};

const str = (v: unknown, max = 2000) =>
  typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null;
const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** NASA sometimes returns http:// links to its own asset host; only https is used. */
export function nasaAssetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.replace(/ /g, '%20'));
  } catch {
    return null;
  }
  if (url.hostname !== 'images-assets.nasa.gov') return null;
  url.protocol = 'https:';
  return url.href;
}

export const nasaOriginUrl = (nasaId: string) =>
  'https://images.nasa.gov/details/' + encodeURIComponent(nasaId);

const KIND = { image: 'image', video: 'video', audio: 'audio' } as const;

function candidate(item: NasaItem): MediaCandidate | null {
  const d = item.data?.[0];
  const nasaId = str(d?.nasa_id, 200);
  const kind = KIND[String(d?.media_type) as keyof typeof KIND];
  if (!d || !nasaId || !ID.test(nasaId) || !kind) return null;
  const preview = item.links?.find((l) => l.rel === 'preview' && l.render === 'image');
  const previewUrl = nasaAssetUrl(preview?.href);
  const keywords = Array.isArray(d.keywords)
    ? d.keywords
        .map((k) => str(k, 60))
        .filter((k): k is string => !!k)
        .slice(0, 20)
    : [];
  const date = str(d.date_created, 40);
  return {
    provider: NASA_IMAGES_ID,
    providerAssetId: nasaId,
    kind,
    title: str(d.title, 300) ?? nasaId,
    description: str(d.description_508, 4000) ?? str(d.description, 4000),
    creator: creatorOf(d),
    originUrl: nasaOriginUrl(nasaId),
    publishedAt: date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null,
    width: null,
    height: null,
    durationMs: null,
    preview: previewUrl
      ? { url: previewUrl, width: num(preview?.width), height: num(preview?.height) }
      : null,
    tags: keywords,
  };
}

function creatorOf(d: NasaData) {
  const parts = [str(d.photographer, 200), str(d.secondary_creator, 200)].filter(Boolean);
  if (parts.length) return parts.join('; ').slice(0, 300);
  const center = str(d.center, 40);
  return center ? `NASA (${center})` : 'NASA';
}

// Agencies, wires and phrases that mean "someone else holds the rights".
const THIRD_PARTY = [
  ['copyright', /©|\(c\)\s|\bcopyright(ed)?\b|all rights reserved/i],
  ['courtesy', /\bcourtesy\s+(?!(?:of\s+)?(?:the\s+)?nasa\b)(?:of\s+)?\w/i],
  ['used with permission', /\bused (with|by) permission\b/i],
  ['news agency', /\b(getty|reuters|associated press|ap photo|afp|shutterstock|alamy)\b/i],
  // Another agency in a credit line ("Credit: ESA/NASA", "Image: JAXA"); a mere mention is fine.
  [
    'other agency credit',
    /\b(?:credits?|image|photo|video)\s*(?:by|:)\s*[^.\n]{0,60}\b(?:esa|jaxa|roscosmos|csa|cnes|dlr|isro|cnsa)\b/i,
  ],
] as const;
const NASA_CREDIT =
  /\bnasa\b|\bjpl\b|caltech|goddard|\bgsfc\b|\bjsc\b|\bksc\b|\bmsfc\b|langley|ames|glenn|armstrong|stennis|\bnoaa\b|\busgs\b/i;

/** Signs that an item is third-party material (not NASA content). */
export function thirdPartySigns(data: NasaData, metadata: Record<string, unknown> = {}) {
  const signals: string[] = [];
  const holders = new Set<string>();
  const description = [str(data.description, 4000), str(data.description_508, 4000)]
    .filter(Boolean)
    .join(' ');
  for (const [name, re] of THIRD_PARTY)
    if (re.test(description)) signals.push(name + ' in description');
  for (const field of ['photographer', 'secondary_creator'] as const) {
    const v = str(data[field], 200);
    if (v && !NASA_CREDIT.test(v)) {
      signals.push(`${field.replace('_', ' ')} not credited to NASA`);
      holders.add(v);
    }
  }
  for (const [key, value] of Object.entries(metadata)) {
    if (!/(copyright|rights|credit|creator|artist|byline)$/i.test(key.split(':').pop() ?? ''))
      continue;
    const v = str(value, 200);
    if (!v || NASA_CREDIT.test(v) || /public domain/i.test(v)) continue;
    signals.push(`${key} names ${v}`);
    holders.add(v);
  }
  const m = description.match(
    /(?:©|\bcopyright\b|\bcourtesy of\b|\bcredit:)\s*([A-Z][\w .&'-]{2,60})/i,
  );
  if (m && !NASA_CREDIT.test(m[1]!)) holders.add(m[1]!.trim());
  return { flagged: signals.length > 0, holders: [...holders].slice(0, 5), signals };
}

export function nasaLicense(
  nasaId: string,
  data: NasaData,
  metadata: Record<string, unknown> = {},
): ProviderLicenseInfo {
  const third = thirdPartySigns(data, metadata);
  const credit = creatorOf(data);
  const nasaCredit = NASA_CREDIT.test(credit) ? credit : 'NASA';
  const notes = [
    'NASA content generally is not subject to US copyright; acknowledge NASA as the source.',
    'Use only in a factual manner; never imply NASA endorsement.',
    'NASA insignia/logos and identifiable NASA employees need clearance for promotional use.',
  ];
  if (third.flagged) {
    notes.unshift(
      'Third-party material suspected: NASA’s use conveys no rights to others; the rights holder must be contacted and the terms documented before any clearance.',
    );
  }
  return third.flagged
    ? {
        licenseKind: 'unknown',
        licenseName: null,
        licenseVersion: null,
        licenseUrl: NASA_IMAGES_TERMS_URL,
        attributionRequired: true,
        attribution: third.holders.join('; ') || null,
        notes,
        evidenceUrl: nasaOriginUrl(nasaId),
        thirdParty: third,
      }
    : {
        licenseKind: 'government_work',
        licenseName: 'NASA Images and Media Usage Guidelines',
        licenseVersion: null,
        licenseUrl: NASA_IMAGES_TERMS_URL,
        attributionRequired: true,
        attribution:
          nasaCredit === 'NASA'
            ? 'NASA'
            : nasaCredit.startsWith('NASA')
              ? nasaCredit
              : 'NASA/' + nasaCredit,
        notes,
        evidenceUrl: nasaOriginUrl(nasaId),
        thirdParty: third,
      };
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};
const RENDITION_ORDER = ['orig', 'large', 'medium', 'small', 'preview', 'mobile', 'thumb'];

/** Files of an item: "<id>~orig.jpg", "<id>~large.mp4", …; metadata and captions are skipped. */
export function nasaRenditions(hrefs: unknown[]): MediaRendition[] {
  const out = new Map<string, MediaRendition>();
  for (const raw of hrefs) {
    const url = nasaAssetUrl(raw);
    if (!url) continue;
    const file = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    const m = file.match(/~([a-z]+)\.([a-z0-9]+)$/i);
    if (!m) continue;
    const ext = m[2]!.toLowerCase();
    const mimeType = MIME[ext];
    if (!mimeType) continue;
    const id = `${m[1]!.toLowerCase()}.${ext}`;
    if (!out.has(id)) {
      out.set(id, {
        id,
        url,
        mimeType,
        width: null,
        height: null,
        sizeBytes: null,
        durationMs: null,
      });
    }
  }
  const rank = (r: MediaRendition) => {
    const i = RENDITION_ORDER.indexOf(r.id.split('.')[0]!);
    return i < 0 ? RENDITION_ORDER.length : i;
  };
  return [...out.values()].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

/** "0:01:23", "83.5 s", "83.5" → ms. */
export function parseDuration(v: unknown): number | null {
  const s = str(v, 40);
  if (!s) return null;
  const hms = s.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (hms)
    return (
      Math.round((Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3])) * 1000) || null
    );
  const sec = s.match(/^(\d+(?:\.\d+)?)\s*s?$/);
  return sec ? Math.round(Number(sec[1]) * 1000) || null : null;
}

function dimensions(meta: Record<string, unknown>) {
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = num(meta[k]);
      if (v) return v;
    }
    return null;
  };
  let width = pick(
    'File:ImageWidth',
    'EXIF:ImageWidth',
    'EXIF:ExifImageWidth',
    'QuickTime:ImageWidth',
    'PNG:ImageWidth',
  );
  let height = pick(
    'File:ImageHeight',
    'EXIF:ImageHeight',
    'EXIF:ExifImageHeight',
    'QuickTime:ImageHeight',
    'PNG:ImageHeight',
  );
  const size = str(meta['Composite:ImageSize'], 40)?.match(/^(\d+)\s*[x ]\s*(\d+)$/);
  if ((!width || !height) && size) {
    width = Number(size[1]);
    height = Number(size[2]);
  }
  return width && height ? { width, height } : { width: null, height: null };
}

function api(path: string, params: Record<string, string> = {}) {
  const url = new URL(path, NASA_IMAGES_API);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.href;
}

async function item(nasaId: string, ctx: ProviderContext) {
  const found = await fetchProviderJson<NasaCollection<NasaItem>>(
    NASA_IMAGES_ID,
    api('/search', { nasa_id: nasaId }),
    ctx,
    { hosts: HOSTS },
  );
  const match = found.collection?.items?.find((i) => str(i.data?.[0]?.nasa_id, 200) === nasaId);
  if (!match) throw new MediaProviderError(NASA_IMAGES_ID, 'not_found');
  return match;
}

export const nasaImagesAdapter: MediaProviderAdapter = {
  id: NASA_IMAGES_ID,
  name: 'NASA Image and Video Library',
  kinds: ['image', 'video', 'audio'],
  optional: false,
  hosts: HOSTS,
  keyVariable: null,
  termsUrl: NASA_IMAGES_TERMS_URL,
  termsSummary:
    'NASA content is generally not copyrighted in the US; credit NASA, never imply endorsement. ' +
    'Third-party material is marked with its holder and needs the holder’s permission. Logos, ' +
    'insignia and identifiable NASA employees need clearance for promotional use.',
  termsCheckedOn: '2026-12-13',

  async search(q, ctx) {
    const types = (q.kinds ?? ['image', 'video', 'audio']).filter((k) => k in KIND);
    const data = await fetchProviderJson<NasaCollection<NasaItem>>(
      NASA_IMAGES_ID,
      api('/search', {
        q: q.text,
        media_type: types.join(','),
        page: String(q.page ?? 1),
        page_size: String(q.perPage ?? 24),
      }),
      ctx,
      { hosts: HOSTS },
    );
    const collection = data.collection;
    if (!collection || !Array.isArray(collection.items)) {
      throw new MediaProviderError(NASA_IMAGES_ID, 'unexpected_response');
    }
    return {
      provider: NASA_IMAGES_ID,
      candidates: collection.items.map(candidate).filter((c): c is MediaCandidate => c !== null),
      page: q.page ?? 1,
      perPage: q.perPage ?? 24,
      total: num(collection.metadata?.total_hits),
      hasMore: !!collection.links?.some((l) => l.rel === 'next'),
    };
  },

  async details(nasaId, ctx): Promise<MediaDetails> {
    if (!ID.test(nasaId)) throw new MediaProviderError(NASA_IMAGES_ID, 'not_found');
    const found = await item(nasaId, ctx);
    const base = candidate(found);
    if (!base) throw new MediaProviderError(NASA_IMAGES_ID, 'unexpected_response');
    const assets = await fetchProviderJson<NasaCollection<{ href?: unknown }>>(
      NASA_IMAGES_ID,
      api('/asset/' + encodeURIComponent(nasaId)),
      ctx,
      { hosts: HOSTS },
    );
    const hrefs = (assets.collection?.items ?? []).map((i) => i.href);
    const renditions = nasaRenditions(hrefs);
    // Technical metadata (size, duration, credits); optional: its absence is not an error.
    let meta: Record<string, unknown> = {};
    const metaUrl = hrefs.map(nasaAssetUrl).find((u) => u?.endsWith('/metadata.json'));
    if (metaUrl) {
      try {
        meta = await fetchProviderJson<Record<string, unknown>>(NASA_IMAGES_ID, metaUrl, ctx, {
          hosts: HOSTS,
        });
      } catch (error) {
        if (!(error instanceof MediaProviderError) || error.code === 'timeout') throw error;
      }
    }
    const { width, height } = dimensions(meta);
    const durationMs =
      base.kind === 'image'
        ? null
        : parseDuration(meta['QuickTime:Duration'] ?? meta['Composite:Duration']);
    const orig = renditions.find((r) => r.id.startsWith('orig.'));
    if (orig) {
      orig.width = width;
      orig.height = height;
      orig.durationMs = durationMs;
      orig.sizeBytes = num(meta['File:FileSize']) ?? null;
    }
    const thumb = renditions.find((r) => r.id.startsWith('thumb.'));
    const clip = renditions.find((r) => /^(preview|small|mobile)\.mp4$/.test(r.id));
    return {
      ...base,
      width,
      height,
      durationMs,
      preview: base.preview ?? (thumb ? { url: thumb.url, width: null, height: null } : null),
      ...(clip && base.preview ? { preview: { ...base.preview, videoUrl: clip.url } } : {}),
      renditions,
      license: nasaLicense(nasaId, found.data![0]!, meta),
    };
  },
};
