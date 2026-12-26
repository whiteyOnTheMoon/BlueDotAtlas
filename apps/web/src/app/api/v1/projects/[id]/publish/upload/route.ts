import type { NextRequest } from 'next/server';
import {
  readYoutubeUploadRoute,
  rejectYoutubeUploadMethod,
  youtubeUploadRoute,
} from '../../../../../../../lib/youtube-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  youtubeUploadRoute(request, params);
export const GET = (request: NextRequest, { params }: Context) =>
  readYoutubeUploadRoute(request, params);
export const PUT = rejectYoutubeUploadMethod;
export const PATCH = rejectYoutubeUploadMethod;
export const DELETE = rejectYoutubeUploadMethod;
export const OPTIONS = rejectYoutubeUploadMethod;
