import type { NextRequest } from 'next/server';
import { rejectYoutubeCallbackMethod, youtubeCallbackRoute } from '../../../../../lib/youtube-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) => youtubeCallbackRoute(request);
export const HEAD = GET;
export const POST = rejectYoutubeCallbackMethod;
export const PUT = rejectYoutubeCallbackMethod;
export const PATCH = rejectYoutubeCallbackMethod;
export const DELETE = rejectYoutubeCallbackMethod;
export const OPTIONS = rejectYoutubeCallbackMethod;
