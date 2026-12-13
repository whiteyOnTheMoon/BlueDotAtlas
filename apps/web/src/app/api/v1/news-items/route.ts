import { listNewsItemsRoute, rejectNewsItemsMethod } from '../../../../lib/news-items-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listNewsItemsRoute;
export const POST = rejectNewsItemsMethod;
export const PUT = rejectNewsItemsMethod;
export const PATCH = rejectNewsItemsMethod;
export const DELETE = rejectNewsItemsMethod;
export const OPTIONS = rejectNewsItemsMethod;
