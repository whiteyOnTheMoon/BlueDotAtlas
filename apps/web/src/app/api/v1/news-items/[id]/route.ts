import type { NextRequest } from 'next/server';
import { readNewsItemRoute, rejectNewsItemsMethod } from '../../../../../lib/news-items-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readNewsItemRoute(request, params);
export const POST = rejectNewsItemsMethod;
export const PUT = rejectNewsItemsMethod;
export const PATCH = rejectNewsItemsMethod;
export const DELETE = rejectNewsItemsMethod;
export const OPTIONS = rejectNewsItemsMethod;
