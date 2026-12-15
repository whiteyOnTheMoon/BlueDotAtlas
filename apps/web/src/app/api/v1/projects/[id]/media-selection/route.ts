import type { NextRequest } from 'next/server';
import {
  getMediaSelectionRoute,
  preselectRoute,
  rejectMediaSelectionMethod,
} from '../../../../../../lib/media-selection-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getMediaSelectionRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) => preselectRoute(request, params);
export const PUT = rejectMediaSelectionMethod;
export const PATCH = rejectMediaSelectionMethod;
export const DELETE = rejectMediaSelectionMethod;
export const OPTIONS = rejectMediaSelectionMethod;
