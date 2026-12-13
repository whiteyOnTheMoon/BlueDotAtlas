import { Readable } from 'node:stream';
import { NextResponse, type NextRequest } from 'next/server';
import {
  getPublishedVideo,
  isPublicSlug,
  openDatabase,
  type PublicVideoDetail,
} from '@bluedotatlas/db/public';
import { parseByteRange } from './byte-range';
import { openVideoStorage } from './media-storage';

/**
 * Roadmap 066: public video detail page and its three media routes. Everything is
 * looked up through getPublishedVideo, so an unpublished, uncleared, scheduled or
 * deleted video is a plain 404 – the same answer as an unknown slug. Read-only.
 */
export type PublicVideoLookup =
  { state: 'ok'; video: PublicVideoDetail } | { state: 'missing' } | { state: 'unavailable' };

export async function readPublicVideo(slug: string): Promise<PublicVideoLookup> {
  if (!isPublicSlug(slug)) return { state: 'missing' };
  try {
    const connection = openDatabase();
    try {
      const video = await getPublishedVideo(connection, slug);
      return video ? { state: 'ok', video } : { state: 'missing' };
    } finally {
      await connection.pool.end();
    }
  } catch {
    return { state: 'unavailable' };
  }
}

export type PublicVideoFile = 'media' | 'poster' | 'subtitles';

const CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  vtt: 'text/vtt; charset=utf-8',
};
const ALLOWED: Record<PublicVideoFile, readonly string[]> = {
  media: ['mp4'],
  poster: ['jpg', 'png', 'webp'],
  subtitles: ['vtt'],
};
const MAX_COMPANION_BYTES: Record<PublicVideoFile, number> = {
  media: Number.POSITIVE_INFINITY, // storage hard limit applies (DEC-083)
  poster: 8 * 1024 ** 2,
  subtitles: 2 * 1024 ** 2,
};
const BASE_HEADERS = {
  // Revalidate every time: a withdrawn video must stop playing immediately (067).
  'Cache-Control': 'public, no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function plain(status: number, message: string, extra: Record<string, string> = {}) {
  return new NextResponse(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

export async function servePublicVideoFile(
  request: NextRequest,
  params: Promise<{ slug: string }>,
  which: PublicVideoFile,
) {
  if (request.nextUrl.searchParams.size) return plain(400, 'Unexpected query parameters');
  const lookup = await readPublicVideo((await params).slug);
  if (lookup.state === 'unavailable') return plain(503, 'Temporarily unavailable');
  if (lookup.state === 'missing') return plain(404, 'Not found');
  const file =
    which === 'media'
      ? lookup.video.media
      : which === 'poster'
        ? lookup.video.poster
        : lookup.video.subtitles;
  if (!file) return plain(404, 'Not found');
  const extension = file.storageKey.split('.').at(-1)?.toLowerCase() ?? '';
  if (!ALLOWED[which].includes(extension)) return plain(404, 'Not found');

  let opened;
  try {
    opened = await (await openVideoStorage()).openForStreaming(file.storageKey);
  } catch {
    return plain(404, 'Not found');
  }
  if (opened.size > MAX_COMPANION_BYTES[which]) {
    await opened.close();
    return plain(404, 'Not found');
  }
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': 'inline',
  };
  if (file.sha256) headers.ETag = `"${file.sha256}"`;
  const range = parseByteRange(request.headers.get('range'), opened.size);
  if (range === null) {
    await opened.close();
    return new NextResponse(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${opened.size}` },
    });
  }
  const { start, end } = range === 'none' ? { start: 0, end: opened.size - 1 } : range;
  headers['Content-Length'] = String(end - start + 1);
  if (range !== 'none') headers['Content-Range'] = `bytes ${start}-${end}/${opened.size}`;
  const status = range === 'none' ? 200 : 206;
  if (request.method === 'HEAD') {
    await opened.close();
    return new NextResponse(null, { status, headers });
  }
  const body = Readable.toWeb(opened.stream(start, end) as Readable) as ReadableStream;
  return new NextResponse(body, { status, headers });
}

/** Public media routes are read-only: every other method is 405. */
export function publicMethodDenied() {
  return plain(405, 'Method not allowed', { Allow: 'GET, HEAD' });
}

export function publicVideoPaths(slug: string) {
  const base = '/videos/' + encodeURIComponent(slug);
  return {
    page: base,
    media: base + '/media',
    poster: base + '/poster',
    subtitles: base + '/subtitles',
  };
}
