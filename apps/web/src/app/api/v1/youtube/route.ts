import type { NextRequest } from 'next/server';
import { readYoutubeRoute, rejectYoutubeMethod } from '../../../../lib/youtube-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) => readYoutubeRoute(request);
export const HEAD = GET;
export const POST = rejectYoutubeMethod;
export const PUT = rejectYoutubeMethod;
export const PATCH = rejectYoutubeMethod;
export const DELETE = rejectYoutubeMethod;
export const OPTIONS = rejectYoutubeMethod;
