import type { NextRequest } from 'next/server';
import {
  readTakeTimingRoute,
  rejectTakeTimingMethod,
} from '../../../../../../../../../../lib/narration-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; takeId: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readTakeTimingRoute(request, params, 'timestamps');
export const POST = rejectTakeTimingMethod;
export const PUT = rejectTakeTimingMethod;
export const PATCH = rejectTakeTimingMethod;
export const DELETE = rejectTakeTimingMethod;
export const OPTIONS = rejectTakeTimingMethod;
