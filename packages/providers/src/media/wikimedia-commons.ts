// Roadmap 101: Wikimedia Commons as a reviewed supplement to the media search.
//
// Official MediaWiki Action API (no key): https://commons.wikimedia.org/w/api.php with
// generator=search in the File namespace and prop=imageinfo (url, size, mime, mediatype,
// extmetadata); files on https://upload.wikimedia.org, thumbnails on thumb.wikimedia.org. Reuse rules:
// https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en — the license
// is set PER FILE on its description page; reusers credit author, license (with link) and
// source, and keep share-alike terms. Commons is not one "everything is free" license (015).
//
// Rules (DEC-152), all of them only a proposal for the rights review (106), never a clearance:
// - CC0 / public domain / CC BY → proposed with their kind; CC BY needs a known author.
// - CC BY-SA → proposed as cc_by_sa with a share-alike note: the film may become an adaptation
//   under the same license, so the review decides per use.
// - NC, ND, non-free, unrecognised licenses (GFDL only, FAL, …) or a missing author where
//   credit is required → license kind `unknown`, which can never be cleared (097 gate).
// - Non-copyright restrictions (personality rights, trademarks, insignia) → notes and the
//   third-party flag, so the review sees them.
import { MediaProviderError } from './errors.js';
import { fetchProviderJson } from './http.js';
import type {
  MediaCandidate,
  MediaDetails,
  MediaProviderAdapter,
  MediaRendition,
  MediaSearchQuery,
  ProviderContext,
  ProviderLicenseInfo,
} from './types.js';
import type { LicenseKind, MediaKind } from '@bluedotatlas/core/media-assets';

export const COMMONS_ID = 'wikimedia_commons';
export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
/** Pause before the single retry of a busy search backend. */
export const COMMONS_RETRY_MS = 1500;
export const COMMONS_TERMS_URL =
  'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en';
// Thumbnails are served from thumb.wikimedia.org (seen live 14.12.2026), files from upload.
const HOSTS = ['commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org'] as const;
const PREVIEW_HOSTS = ['thumb.wikimedia.org', 'upload.wikimedia.org'] as const;
/** The page id is the provider asset id: digits only, stable across renames. */
const PAGE_ID = /^[1-9][0-9]{0,11}$/;
/** A standard Wikimedia thumbnail step (non-standard widths are not always rendered). */
const PREVIEW_WIDTH = 500;
const COMMONS_KINDS: readonly MediaKind[] = ['image', 'graphic', 'video', 'audio'];

type Meta = Record<string, { value?: unknown } | undefined>;
type ImageInfo = {
  url?: unknown;
  descriptionurl?: unknown;
  thumburl?: unknown;
  thumbwidth?: unknown;
  thumbheight?: unknown;
  width?: unknown;
  height?: unknown;
  size?: unknown;
  duration?: unknown;
  mime?: unknown;
  mediatype?: unknown;
  extmetadata?: Meta;
};
type CommonsPage = {
  pageid?: unknown;
  ns?: unknown;
  title?: unknown;
  index?: unknown;
  missing?: unknown;
  imageinfo?: ImageInfo[];
};
type CommonsAnswer = {
  error?: { code?: unknown };
  continue?: Record<string, unknown>;
  query?: { pages?: CommonsPage[] };
};

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** extmetadata values are HTML fragments: tags removed, entities decoded, spaces collapsed. */
export function plainText(raw: unknown, max = 2000): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : '';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, max) : null;
}

const meta = (m: Meta | undefined, key: string, max = 2000) => plainText(m?.[key]?.value, max);
const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const flag = (v: string | null) => (v === null ? null : /^(true|1|yes)$/i.test(v));

/**
 * Only https links on the Commons hosts are passed on (thumbnails, files, pages); Wikimedia's
 * tracking parameters (`utm_*`) are removed.
 */
export function commonsUrl(
  raw: unknown,
  host?: (typeof HOSTS)[number] | readonly (typeof HOSTS)[number][],
): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
  } catch {
    return null;
  }
  if (!(HOSTS as readonly string[]).includes(url.hostname)) return null;
  if (host && !(typeof host === 'string' ? [host] : host).includes(url.hostname as never)) {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  url.protocol = 'https:';
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_')) url.searchParams.delete(key);
  }
  return url.href;
}

const KIND: Record<string, MediaKind> = {
  BITMAP: 'image',
  DRAWING: 'graphic',
  VIDEO: 'video',
  AUDIO: 'audio',
};
/** CirrusSearch file type keyword per kind. */
const FILETYPE: Record<MediaKind, string> = {
  image: 'bitmap',
  graphic: 'drawing',
  video: 'video',
  audio: 'audio',
};

export type CommonsLicense = {
  kind: LicenseKind;
  /** Why the kind was downgraded to `unknown`, if it was. */
  blockedBecause: string | null;
  shareAlike: boolean;
};

/**
 * Maps the file's license code (extmetadata `License`, e.g. "cc-by-sa-4.0", "cc0", "pd") to a
 * license kind. Anything not clearly free → `unknown` with the reason.
 */
export function commonsLicenseKind(code: string | null, shortName: string | null): CommonsLicense {
  const c = (code ?? '').toLowerCase().trim();
  const name = (shortName ?? '').toLowerCase();
  const nc = /(^|-)nc(-|$)/.test(c) || /\bnc\b|noncommercial|non-commercial/.test(name);
  const nd = /(^|-)nd(-|$)/.test(c) || /\bnd\b|noderiv|no deriv/.test(name);
  if (nc || nd) {
    return {
      kind: 'unknown',
      blockedBecause:
        'The license restricts ' +
        [nc ? 'commercial use (NC)' : '', nd ? 'changes (ND)' : ''].filter(Boolean).join(' and ') +
        ', which a monetisable, edited film cannot meet.',
      shareAlike: false,
    };
  }
  if (c === 'cc0' || /^cc-?zero/.test(c) || /^cc0\b/.test(name)) {
    return { kind: 'cc0', blockedBecause: null, shareAlike: false };
  }
  if (c === 'pd' || c.startsWith('pd-') || /^public domain\b/.test(name)) {
    return { kind: 'public_domain', blockedBecause: null, shareAlike: false };
  }
  if (/^cc-by-sa(-\d|$)/.test(c))
    return { kind: 'cc_by_sa', blockedBecause: null, shareAlike: true };
  if (/^cc-by(-\d|$)/.test(c)) return { kind: 'cc_by', blockedBecause: null, shareAlike: false };
  return {
    kind: 'unknown',
    blockedBecause: shortName
      ? `“${shortName}” is not one of the licenses this tool can propose (CC0, public domain, CC BY, CC BY-SA); review it by hand.`
      : 'The file states no machine-readable license.',
    shareAlike: false,
  };
}

const RESTRICTION_NOTES: Record<string, string> = {
  personality: 'Shows identifiable people: personality rights apply independently of the license.',
  trademarked: 'Contains a trademark or logo: the license does not cover trademark rights.',
  insignia: 'Contains official insignia: their use is restricted by law.',
  'ngo-logo': 'Contains an organisation logo: the license does not cover trademark rights.',
  costume: 'Shows a costume or character design that may be protected separately.',
  currency: 'Shows currency: reproduction is regulated in some countries.',
};

/** "File:Hurricane Polo 2026.jpg" → "Hurricane Polo 2026". */
const fileTitle = (title: string) => title.replace(/^File:/i, '').replace(/\.[a-z0-9]{2,5}$/i, '');

/**
 * Credit line after the Commons reuse guidance (title, author, source, license with link):
 * `“Title” by Author, via Wikimedia Commons, CC BY 4.0 (https://…)`.
 */
export function commonsCredit(parts: {
  title: string;
  author: string | null;
  licenseName: string | null;
  licenseUrl: string | null;
}) {
  const by = parts.author ? ` by ${parts.author}` : '';
  const license = parts.licenseName
    ? `, ${parts.licenseName}${parts.licenseUrl ? ` (${parts.licenseUrl})` : ''}`
    : '';
  return `“${parts.title}”${by}, via Wikimedia Commons${license}`.slice(0, 500);
}

export function commonsLicense(title: string, info: ImageInfo): ProviderLicenseInfo {
  const m = info.extmetadata;
  const shortName = meta(m, 'LicenseShortName', 200);
  const code = meta(m, 'License', 80);
  const licenseUrl = commonsUrl(meta(m, 'LicenseUrl', 500)) ?? httpsUrl(meta(m, 'LicenseUrl', 500));
  const author = meta(m, 'Artist', 300) ?? meta(m, 'Credit', 300);
  const nonFree = flag(meta(m, 'NonFree', 10)) === true;
  const attributionFlag = flag(meta(m, 'AttributionRequired', 10));
  const restrictions = (meta(m, 'Restrictions', 300) ?? '')
    .split('|')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  const mapped = commonsLicenseKind(code, shortName);
  let kind = mapped.kind;
  let blocked = nonFree
    ? 'The file is marked as non-free (fair use elsewhere); it may not be reused.'
    : mapped.blockedBecause;
  if (nonFree) kind = 'unknown';
  const attributionRequired =
    attributionFlag ?? (kind === 'cc_by' || kind === 'cc_by_sa' || kind === 'unknown');
  if (!blocked && attributionRequired && !author) {
    kind = 'unknown';
    blocked = 'Credit is required, but the file names no author.';
  }
  const evidenceUrl = commonsUrl(info.descriptionurl, 'commons.wikimedia.org');
  const name = fileTitle(title);
  const notes = [
    'The license is set per file on its Commons page; check that page, not this summary.',
    'Credit title, author, source (Wikimedia Commons) and license with its link wherever the file is shown.',
  ];
  if (blocked) notes.unshift('Blocked: ' + blocked);
  if (mapped.shareAlike) {
    notes.push(
      'Share-alike: an adapted film may have to be released under the same license; decide per use in the rights review.',
    );
  }
  for (const r of restrictions) {
    notes.push(RESTRICTION_NOTES[r] ?? `Further restriction stated on the file page: ${r}.`);
  }
  return {
    licenseKind: kind,
    licenseName: shortName,
    licenseVersion: code?.match(/-(\d+(?:\.\d+)?)(?:-[a-z]{2,3})?$/i)?.[1] ?? null,
    licenseUrl,
    attributionRequired,
    attribution:
      attributionRequired || author
        ? commonsCredit({ title: name, author, licenseName: shortName, licenseUrl })
        : null,
    notes,
    evidenceUrl,
    thirdParty: {
      flagged: restrictions.length > 0,
      holders: [],
      signals: restrictions.map((r) => 'restriction: ' + r),
    },
  };
}

function httpsUrl(raw: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** "2005:08:28 12:00:00", "2005-08-28", "28 August 2005" → ISO, or null when unclear. */
export function commonsDate(raw: string | null): string | null {
  if (!raw) return null;
  const iso = raw.match(/\b(\d{4})[-:](\d{2})[-:](\d{2})\b/);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    return d.getUTCMonth() === Number(iso[2]) - 1 && d.getUTCDate() === Number(iso[3])
      ? d.toISOString()
      : null;
  }
  return null;
}

function candidate(p: CommonsPage): MediaCandidate | null {
  const info = p.imageinfo?.[0];
  const id = typeof p.pageid === 'number' ? String(p.pageid) : null;
  const title = typeof p.title === 'string' ? p.title : null;
  const kind = KIND[String(info?.mediatype)];
  const originUrl = commonsUrl(info?.descriptionurl, 'commons.wikimedia.org');
  if (!info || !id || !PAGE_ID.test(id) || !title || !kind || !originUrl || p.ns !== 6) return null;
  const m = info.extmetadata;
  const preview = commonsUrl(info.thumburl, PREVIEW_HOSTS);
  const categories = (meta(m, 'Categories', 2000) ?? '')
    .split('|')
    .map((c) => c.trim())
    .filter((c) => c && c.length <= 60)
    .slice(0, 20);
  const duration = typeof info.duration === 'number' ? info.duration : Number(info.duration);
  return {
    provider: COMMONS_ID,
    providerAssetId: id,
    kind,
    title: (meta(m, 'ObjectName', 300) ?? fileTitle(title)).slice(0, 300),
    description: meta(m, 'ImageDescription', 4000),
    creator: meta(m, 'Artist', 300),
    originUrl,
    publishedAt: commonsDate(meta(m, 'DateTimeOriginal', 80)),
    width: kind === 'audio' ? null : num(info.width),
    height: kind === 'audio' ? null : num(info.height),
    durationMs:
      kind === 'video' || kind === 'audio'
        ? Number.isFinite(duration) && duration > 0
          ? Math.round(duration * 1000)
          : null
        : null,
    preview: preview
      ? { url: preview, width: num(info.thumbwidth), height: num(info.thumbheight) }
      : null,
    tags: categories,
  };
}

/** Original file plus the preview size; both on upload.wikimedia.org only. */
export function commonsRenditions(info: ImageInfo): MediaRendition[] {
  const out: MediaRendition[] = [];
  const original = commonsUrl(info.url, 'upload.wikimedia.org');
  const kind = KIND[String(info.mediatype)];
  if (original) {
    const duration = typeof info.duration === 'number' ? info.duration : Number(info.duration);
    out.push({
      id: 'original',
      url: original,
      mimeType: typeof info.mime === 'string' ? info.mime.slice(0, 100) : null,
      width: kind === 'audio' ? null : num(info.width),
      height: kind === 'audio' ? null : num(info.height),
      sizeBytes: num(info.size),
      durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : null,
    });
  }
  const thumb = commonsUrl(info.thumburl, PREVIEW_HOSTS);
  if (thumb && thumb !== original) {
    out.push({
      id: 'preview',
      url: thumb,
      mimeType: /\.png($|\?)/i.test(thumb) ? 'image/png' : 'image/jpeg',
      width: num(info.thumbwidth),
      height: num(info.thumbheight),
      sizeBytes: null,
      durationMs: null,
    });
  }
  return out;
}

const IMAGEINFO = {
  prop: 'imageinfo',
  iiprop: 'url|size|mime|mediatype|extmetadata',
  iiurlwidth: String(PREVIEW_WIDTH),
  iiextmetadatalanguage: 'en',
  iiextmetadatafilter: [
    'ObjectName',
    'ImageDescription',
    'DateTimeOriginal',
    'Artist',
    'Credit',
    'License',
    'LicenseShortName',
    'LicenseUrl',
    'UsageTerms',
    'AttributionRequired',
    'Copyrighted',
    'NonFree',
    'Restrictions',
    'Categories',
  ].join('|'),
};

function api(params: Record<string, string>) {
  const url = new URL(COMMONS_API);
  // maxlag: Commons asks bots to back off when its databases lag (API etiquette).
  for (const [k, v] of Object.entries({
    action: 'query',
    format: 'json',
    formatversion: '2',
    maxlag: '5',
    ...params,
  })) {
    url.searchParams.set(k, v);
  }
  return url.href;
}

/** MediaWiki answer codes for a busy or failing search backend: worth one quick retry. */
const RETRY_CODES = new Set([
  'search-too-busy',
  'search-backend-error',
  'internal_api_error_DBQueryError',
]);
const API_CODE = /^[A-Za-z0-9_.:-]{1,80}$/;

async function query(params: Record<string, string>, ctx: ProviderContext) {
  for (let attempt = 1; ; attempt++) {
    const answer = await fetchProviderJson<CommonsAnswer>(COMMONS_ID, api(params), ctx, {
      hosts: HOSTS,
    });
    if (!answer.error) return answer;
    const raw = String(answer.error.code ?? '');
    const apiCode = API_CODE.test(raw) ? raw : 'unknown';
    if (attempt === 1 && RETRY_CODES.has(apiCode)) {
      await new Promise((r) => setTimeout(r, COMMONS_RETRY_MS));
      continue;
    }
    throw new MediaProviderError(
      COMMONS_ID,
      apiCode === 'maxlag' || apiCode === 'ratelimited' ? 'rate_limited' : 'http_error',
      { apiCode },
    );
  }
}

/** Search text with the file type keyword when exactly one kind is asked for. */
export function commonsSearchText(q: Pick<MediaSearchQuery, 'text' | 'kinds'>) {
  const text = q.text.replace(
    /\b(filetype|insource|intitle|incategory|deepcat|haswbstatement):\S*/gi,
    ' ',
  );
  const clean = text.replace(/\s+/g, ' ').trim();
  const kinds = q.kinds ?? [];
  return kinds.length === 1 ? `${clean} filetype:${FILETYPE[kinds[0]!]}` : clean;
}

export const wikimediaCommonsAdapter: MediaProviderAdapter = {
  id: COMMONS_ID,
  name: 'Wikimedia Commons',
  kinds: COMMONS_KINDS,
  optional: false,
  hosts: HOSTS,
  keyVariable: null,
  termsUrl: COMMONS_TERMS_URL,
  termsSummary:
    'License per file (CC0, public domain, CC BY, CC BY-SA, …) on its Commons page; credit ' +
    'title, author, source and license with link; share-alike terms carry over to adaptations. ' +
    'NC/ND, non-free or unclear licenses stay blocked. Personality and trademark rights are ' +
    'separate from the license.',
  termsCheckedOn: '2026-12-14',

  async search(q, ctx) {
    const page = q.page ?? 1;
    const perPage = q.perPage ?? 24;
    const kinds = q.kinds ?? COMMONS_KINDS;
    const answer = await query(
      {
        generator: 'search',
        gsrsearch: commonsSearchText({ text: q.text, kinds }),
        gsrnamespace: '6',
        gsrlimit: String(perPage),
        gsroffset: String((page - 1) * perPage),
        ...IMAGEINFO,
      },
      ctx,
    );
    const pages = answer.query?.pages ?? [];
    if (!Array.isArray(pages)) throw new MediaProviderError(COMMONS_ID, 'unexpected_response');
    // generator results come unordered; `index` is the search rank.
    const ranked = [...pages].sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
    return {
      provider: COMMONS_ID,
      candidates: ranked
        .map(candidate)
        .filter((c): c is MediaCandidate => c !== null && kinds.includes(c.kind)),
      page,
      perPage,
      total: null,
      hasMore: !!answer.continue,
    };
  },

  async details(pageId, ctx): Promise<MediaDetails> {
    if (!PAGE_ID.test(pageId)) throw new MediaProviderError(COMMONS_ID, 'not_found');
    const answer = await query({ pageids: pageId, ...IMAGEINFO }, ctx);
    const p = answer.query?.pages?.find((x) => String(x.pageid) === pageId);
    if (!p || p.missing) throw new MediaProviderError(COMMONS_ID, 'not_found');
    const base = candidate(p);
    if (!base) throw new MediaProviderError(COMMONS_ID, 'unexpected_response');
    const info = p.imageinfo![0]!;
    return {
      ...base,
      renditions: commonsRenditions(info),
      license: commonsLicense(String(p.title), info),
    };
  },
};
