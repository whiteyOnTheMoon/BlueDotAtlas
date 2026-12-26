import type { NextRequest } from 'next/server';
import { disconnectYoutubeRoute, rejectYoutubeActionMethod } from '../../../../../lib/youtube-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = (request: NextRequest) => disconnectYoutubeRoute(request);
export const GET = rejectYoutubeActionMethod;
export const PUT = rejectYoutubeActionMethod;
export const PATCH = rejectYoutubeActionMethod;
export const DELETE = rejectYoutubeActionMethod;
export const OPTIONS = rejectYoutubeActionMethod;
