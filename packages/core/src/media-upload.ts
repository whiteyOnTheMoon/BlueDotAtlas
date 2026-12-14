/**
 * Roadmap 103: own media uploads. Pure rules shared by the web upload route and the media
 * worker: allowed formats and sizes, magic-byte sniffing, safe display names and the verdict
 * on an ffprobe report. A file reaches the library (and so any renderer path) only after the
 * worker found the sniffed format, the container and every stream consistent and a decode
 * test clean (DEC-153). Everything else stays in quarantine and is rejected with reasons.
 */
import type { MediaKind } from './media-assets.js';

export const MEDIA_UPLOAD_VERSION = 'media-upload-103-v1';

export const uploadFormats = ['jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'wav', 'mp3'] as const;
export type UploadFormat = (typeof uploadFormats)[number];

const MiB = 1024 * 1024;

/**
 * One upload is one HTTP request. The studio is reached through a Cloudflare tunnel, which
 * accepts request bodies up to 100 MB, so a single file stays below that (DEC-153). Larger
 * footage needs a chunked upload (later) or a provider import.
 */
export const UPLOAD_REQUEST_LIMIT = 95 * MiB;

export type UploadFormatSpec = {
  kind: MediaKind;
  mimeType: string;
  /** Library file extension (storage policy 028 allows exactly these). */
  extension: string;
  maxBytes: number;
  label: string;
};

export const UPLOAD_FORMATS: Record<UploadFormat, UploadFormatSpec> = {
  jpeg: {
    kind: 'image',
    mimeType: 'image/jpeg',
    extension: 'jpg',
    maxBytes: 50 * MiB,
    label: 'JPEG',
  },
  png: { kind: 'image', mimeType: 'image/png', extension: 'png', maxBytes: 50 * MiB, label: 'PNG' },
  webp: {
    kind: 'image',
    mimeType: 'image/webp',
    extension: 'webp',
    maxBytes: 50 * MiB,
    label: 'WebP',
  },
  mp4: {
    kind: 'video',
    mimeType: 'video/mp4',
    extension: 'mp4',
    maxBytes: UPLOAD_REQUEST_LIMIT,
    label: 'MP4',
  },
  mov: {
    kind: 'video',
    mimeType: 'video/quicktime',
    extension: 'mov',
    maxBytes: UPLOAD_REQUEST_LIMIT,
    label: 'QuickTime MOV',
  },
  webm: {
    kind: 'video',
    mimeType: 'video/webm',
    extension: 'webm',
    maxBytes: UPLOAD_REQUEST_LIMIT,
    label: 'WebM',
  },
  wav: {
    kind: 'audio',
    mimeType: 'audio/wav',
    extension: 'wav',
    maxBytes: UPLOAD_REQUEST_LIMIT,
    label: 'WAV',
  },
  mp3: {
    kind: 'audio',
    mimeType: 'audio/mpeg',
    extension: 'mp3',
    maxBytes: UPLOAD_REQUEST_LIMIT,
    label: 'MP3',
  },
};

/** Largest accepted upload (the route refuses longer bodies before reading them). */
export const MAX_UPLOAD_BYTES = Math.max(...Object.values(UPLOAD_FORMATS).map((f) => f.maxBytes));
/** Bytes the sniffer needs from the start of a file. */
export const SNIFF_BYTES = 64;
/** Default space for own uploads (library and quarantine together), below the 20 GiB pool. */
export const DEFAULT_UPLOAD_QUOTA_BYTES = 10 * 1024 * MiB;

const ascii = (b: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...b.subarray(start, end));

/** The format the file's first bytes say it is, or null (SVG, GIF, TIFF, HEIC, PDF, …). */
export function sniffFormat(head: Uint8Array): UploadFormat | null {
  if (head.length < 12) return null;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => head[i] === v)) {
    return 'png';
  }
  if (ascii(head, 0, 4) === 'RIFF') {
    const type = ascii(head, 8, 12);
    if (type === 'WEBP') return 'webp';
    if (type === 'WAVE') return 'wav';
    return null;
  }
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (brand === 'qt  ') return 'mov';
    if (/^(isom|iso[2-9]|mp41|mp42|avc1|M4V |MSNV|dash|mmp4)$/.test(brand)) return 'mp4';
    return null;
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    // EBML: only the WebM doc type (Matroska in general is not accepted).
    return ascii(head, 0, Math.min(head.length, SNIFF_BYTES)).includes('webm') ? 'webm' : null;
  }
  if (ascii(head, 0, 3) === 'ID3') return 'mp3';
  // MPEG-1/2 Layer III frame sync without an ID3 tag.
  if (head[0] === 0xff && (head[1]! & 0xfe) === 0xfa) return 'mp3';
  if (head[0] === 0xff && (head[1]! & 0xfe) === 0xf2) return 'mp3';
  return null;
}

/** Declared type must agree with the bytes (a renamed file is refused, not "fixed"). */
export function declaredMatches(declaredMime: string | null, format: UploadFormat) {
  if (!declaredMime) return false;
  const m = declaredMime.toLowerCase().split(';')[0]!.trim();
  const accepted: Record<UploadFormat, string[]> = {
    jpeg: ['image/jpeg', 'image/jpg', 'image/pjpeg'],
    png: ['image/png'],
    webp: ['image/webp'],
    mp4: ['video/mp4', 'video/x-m4v'],
    mov: ['video/quicktime'],
    webm: ['video/webm'],
    wav: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
    mp3: ['audio/mpeg', 'audio/mp3'],
  };
  return accepted[format].includes(m);
}

/**
 * Display name only (never a path): last path segment, NFKC, control and shell-special
 * characters removed, at most 120 characters. Storage keys never use it.
 */
export function safeDisplayName(raw: unknown): string {
  const base = typeof raw === 'string' ? (raw.split(/[\\/]/).pop() ?? '') : '';
  const clean = base
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/[^\p{L}\p{N} ._()+,-]/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s_-]+/, '')
    .trim()
    .slice(0, 120);
  return clean || 'upload';
}

/** Title for the library entry: the display name without extension. */
export const titleFromName = (name: string) =>
  name
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .trim()
    .slice(0, 300) || 'Own upload';

export type UploadProblem =
  | 'unknown_format'
  | 'declared_type_mismatch'
  | 'too_large'
  | 'empty'
  | 'quota_exceeded'
  | 'probe_failed'
  | 'container_mismatch'
  | 'no_media_stream'
  | 'too_many_streams'
  | 'codec_not_allowed'
  | 'dimensions_out_of_range'
  | 'duration_out_of_range'
  | 'unexpected_stream'
  | 'decode_errors'
  | 'size_mismatch'
  | 'duplicate';

export const UPLOAD_PROBLEM_LABELS: Record<UploadProblem, string> = {
  unknown_format:
    'Not an accepted format (JPEG, PNG, WebP, MP4, MOV, WebM, WAV or MP3), judged by the file content.',
  declared_type_mismatch: 'The file type does not match its content (renamed or manipulated file).',
  too_large: 'The file is larger than allowed for its format.',
  empty: 'The file is empty.',
  quota_exceeded: 'The upload space is full.',
  probe_failed: 'The file could not be read as media (damaged or not a media file).',
  container_mismatch: 'The container does not match the file signature.',
  no_media_stream: 'The file contains no picture or sound.',
  too_many_streams: 'The file contains more streams than allowed.',
  codec_not_allowed: 'The file uses a codec that is not accepted.',
  dimensions_out_of_range: 'Width or height is outside the accepted range.',
  duration_out_of_range: 'The length is outside the accepted range.',
  unexpected_stream: 'The file contains embedded attachments or subtitle streams.',
  decode_errors: 'Decoding the file reported errors (damaged file).',
  size_mismatch: 'The stored file differs from the uploaded one.',
  duplicate: 'The same file is already in the library.',
};

/** What the route checks before storing the bytes in quarantine. */
export function precheckUpload(input: {
  declaredMime: string | null;
  sizeBytes: number;
  head: Uint8Array;
}): { format: UploadFormat | null; problems: UploadProblem[] } {
  const problems: UploadProblem[] = [];
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) problems.push('empty');
  const format = sniffFormat(input.head);
  if (!format) problems.push('unknown_format');
  else {
    if (!declaredMatches(input.declaredMime, format)) problems.push('declared_type_mismatch');
    if (input.sizeBytes > UPLOAD_FORMATS[format].maxBytes) problems.push('too_large');
  }
  return { format, problems };
}

/** The subset of `ffprobe -show_streams -show_format -of json` that the verdict reads. */
export type ProbeReport = {
  format?: { format_name?: unknown; duration?: unknown; size?: unknown; nb_streams?: unknown };
  streams?: {
    codec_type?: unknown;
    codec_name?: unknown;
    width?: unknown;
    height?: unknown;
    duration?: unknown;
    disposition?: { attached_pic?: unknown };
  }[];
};

const CONTAINER: Record<UploadFormat, RegExp> = {
  jpeg: /^(image2|jpeg_pipe|mjpeg)$/,
  png: /^(image2|png_pipe|apng)$/,
  webp: /^(image2|webp_pipe|webp)$/,
  mp4: /^mov,mp4,m4a,3gp,3g2,mj2$/,
  mov: /^mov,mp4,m4a,3gp,3g2,mj2$/,
  webm: /^matroska,webm$/,
  wav: /^wav$/,
  mp3: /^mp3$/,
};
const IMAGE_CODEC: Partial<Record<UploadFormat, RegExp>> = {
  jpeg: /^mjpeg$/,
  png: /^png$/,
  webp: /^webp$/,
};
const VIDEO_CODECS = /^(h264|hevc|vp8|vp9|av1|prores|mpeg4)$/;
const AUDIO_CODECS: Partial<Record<UploadFormat, RegExp>> & { video: RegExp } = {
  wav: /^pcm_(s16le|s24le|s32le|f32le)$/,
  mp3: /^mp3$/,
  video: /^(aac|opus|vorbis|mp3|pcm_s16le|pcm_s24le|alac)$/,
};
const LIMITS = {
  minSide: 16,
  maxImageSide: 16_384,
  minVideoSide: 64,
  maxVideoSide: 8192,
  minDurationMs: 100,
  maxDurationMs: 4 * 3600 * 1000,
};

const posNum = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

export type ProbeVerdict = {
  version: string;
  ok: boolean;
  problems: UploadProblem[];
  kind: MediaKind;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  codecs: string[];
};

/** Is the probed file what its signature claims, with accepted streams only? */
export function probeVerdict(format: UploadFormat, report: ProbeReport): ProbeVerdict {
  const spec = UPLOAD_FORMATS[format];
  const problems = new Set<UploadProblem>();
  const streams = Array.isArray(report.streams) ? report.streams : [];
  const container = typeof report.format?.format_name === 'string' ? report.format.format_name : '';
  if (!report.format || !CONTAINER[format].test(container)) problems.add('container_mismatch');
  const type = (s: (typeof streams)[number]) => String(s.codec_type ?? '');
  const codec = (s: (typeof streams)[number]) => String(s.codec_name ?? '');
  const cover = (s: (typeof streams)[number]) => posNum(s.disposition?.attached_pic) === 1;
  const video = streams.filter((s) => type(s) === 'video' && !cover(s));
  const audio = streams.filter((s) => type(s) === 'audio');
  if (streams.some((s) => type(s) === 'attachment' || type(s) === 'subtitle')) {
    problems.add('unexpected_stream');
  }
  let width: number | null = null;
  let height: number | null = null;
  const seconds =
    posNum(report.format?.duration) ?? posNum(video[0]?.duration ?? audio[0]?.duration);
  let durationMs: number | null = seconds === null ? null : Math.round(seconds * 1000);

  if (spec.kind === 'image') {
    durationMs = null;
    if (video.length === 0) problems.add('no_media_stream');
    if (video.length > 1 || audio.length > 0) problems.add('too_many_streams');
    const v = video[0];
    if (v && !IMAGE_CODEC[format]!.test(codec(v))) problems.add('codec_not_allowed');
    width = posNum(v?.width);
    height = posNum(v?.height);
    if (
      !width ||
      !height ||
      Math.min(width, height) < LIMITS.minSide ||
      Math.max(width, height) > LIMITS.maxImageSide
    ) {
      problems.add('dimensions_out_of_range');
    }
  } else if (spec.kind === 'video') {
    if (video.length === 0) problems.add('no_media_stream');
    if (video.length > 1 || audio.length > 2) problems.add('too_many_streams');
    if (video.some((s) => !VIDEO_CODECS.test(codec(s)))) problems.add('codec_not_allowed');
    if (audio.some((s) => !AUDIO_CODECS.video.test(codec(s)))) problems.add('codec_not_allowed');
    width = posNum(video[0]?.width);
    height = posNum(video[0]?.height);
    if (
      !width ||
      !height ||
      Math.min(width, height) < LIMITS.minVideoSide ||
      Math.max(width, height) > LIMITS.maxVideoSide
    ) {
      problems.add('dimensions_out_of_range');
    }
  } else {
    // Audio: an MP3 may carry cover art (attached picture), nothing else.
    if (audio.length === 0) problems.add('no_media_stream');
    if (audio.length > 1 || video.length > 0) problems.add('too_many_streams');
    if (audio[0] && !AUDIO_CODECS[format]!.test(codec(audio[0]))) problems.add('codec_not_allowed');
  }
  if (
    spec.kind !== 'image' &&
    (durationMs === null || durationMs < LIMITS.minDurationMs || durationMs > LIMITS.maxDurationMs)
  ) {
    problems.add('duration_out_of_range');
  }
  if (spec.kind === 'audio') {
    width = null;
    height = null;
  }
  const ok = problems.size === 0;
  return {
    version: MEDIA_UPLOAD_VERSION,
    ok,
    problems: [...problems],
    kind: spec.kind,
    mimeType: spec.mimeType,
    width: width === null ? null : Math.round(width),
    height: height === null ? null : Math.round(height),
    durationMs,
    codecs: streams.map(codec).filter(Boolean).slice(0, 6),
  };
}

/** Upload states: only `accepted` files are in the library (and so in renderer paths). */
export const uploadStatuses = ['quarantined', 'accepted', 'rejected'] as const;
export type UploadStatus = (typeof uploadStatuses)[number];

/** Origin recorded for an own upload (media_assets needs an http(s) origin). */
export const ownUploadOrigin = (uploadId: string) =>
  'https://bluedotatlas.invalid/own-uploads/' + uploadId;
export const OWN_UPLOAD_PROVIDER = 'own_upload';
