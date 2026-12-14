import { Readable } from 'node:stream';
import { NextResponse, type NextRequest } from 'next/server';
import { parseGalleryQuery, parseMediaDecisionInput } from '@bluedotatlas/core/media-gallery';
import {
  decideProjectMedia,
  libraryFileForAsset,
  listProjectMedia,
  MediaAssetNotFound,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { parseByteRange } from './byte-range';
import { openUploadStorage } from './media-upload-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 104: the media gallery of studio step 4. GET lists library assets with the
 * project's decision (filters: q, kind, provider, resolution, rights, decision); POST
 * `{ assetIds, decision: approved|rejected|remove, note? }` decides several at once. The
 * file route streams accepted own uploads (103) for the preview player. Admin only.
 */
async function uuidParam(value: Promise<Record<string, string>>, key: string) {
  try {
    return parseApiUuid((await value)[key] ?? '');
  } catch {
    return null;
  }
}

const notFound = () => problem(404, 'not_found', 'Resource not found');

export async function listProjectMediaRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = await uuidParam(params, 'id');
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const query = parseGalleryQuery(request.nextUrl.searchParams);
  if (!query.ok) return problem(400, 'invalid_input', query.message, query.field);
  return databaseAction(async (connection) => {
    try {
      return result(await listProjectMedia(connection, id, query.value));
    } catch (error) {
      if (error instanceof ProjectNotFound) return notFound();
      throw error;
    }
  });
}

export async function decideProjectMediaRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const id = await uuidParam(params, 'id');
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const input = parseMediaDecisionInput(body.json);
  if (!input.ok) return problem(400, 'invalid_input', input.message, input.field);
  return databaseAction(async (connection) => {
    try {
      return result(await decideProjectMedia(connection, id, input.value));
    } catch (error) {
      if (error instanceof ProjectNotFound) return notFound();
      if (error instanceof MediaAssetNotFound)
        return problem(404, 'asset_not_found', 'Media asset not found', 'assetIds');
      if (error instanceof ProjectMediaLocked)
        return problem(
          409,
          'media_locked',
          'Project media cannot be changed while the project is in review, approved or archived',
        );
      throw error;
    }
  });
}

export function rejectProjectMediaMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

const PLAYABLE = /^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm)|audio\/(wav|x-wav|mpeg))$/;

/** Streams an accepted own upload from the private library (Range for the video player). */
export async function mediaAssetFileRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = await uuidParam(params, 'id');
  if (!id) return problem(400, 'invalid_input', 'Invalid media asset identifier', 'id');
  return databaseAction(async (connection) => {
    const file = await libraryFileForAsset(connection, id);
    if (!file || !PLAYABLE.test(file.mimeType)) return notFound();
    let opened;
    try {
      opened = await (await openUploadStorage()).openForStreaming(file.storageKey);
    } catch {
      return notFound();
    }
    const headers: Record<string, string> = {
      'Content-Type': file.mimeType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'inline',
      'Accept-Ranges': 'bytes',
    };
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
  });
}

export function rejectMediaAssetFileMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
