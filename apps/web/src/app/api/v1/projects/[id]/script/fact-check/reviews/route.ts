import type { NextRequest } from 'next/server';
import {
  recordFactReviewRoute,
  rejectFactReviewMethod,
} from '../../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  recordFactReviewRoute(request, params);
export const GET = rejectFactReviewMethod;
export const PUT = rejectFactReviewMethod;
export const PATCH = rejectFactReviewMethod;
export const DELETE = rejectFactReviewMethod;
export const OPTIONS = rejectFactReviewMethod;
