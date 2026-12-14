import {
  listMediaCacheRoute,
  rejectMediaCacheMethod,
  requestMediaCacheRoute,
} from '../../../../lib/media-cache-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listMediaCacheRoute;
export const POST = requestMediaCacheRoute;
export const PUT = rejectMediaCacheMethod;
export const PATCH = rejectMediaCacheMethod;
export const DELETE = rejectMediaCacheMethod;
export const OPTIONS = rejectMediaCacheMethod;
