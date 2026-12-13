import type { NextRequest } from 'next/server';
import {
  applyVisualIntentsRoute,
  readVisualIntentsRoute,
  rejectVisualIntentsMethod,
} from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readVisualIntentsRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  applyVisualIntentsRoute(request, params);
export const PUT = rejectVisualIntentsMethod;
export const PATCH = rejectVisualIntentsMethod;
export const DELETE = rejectVisualIntentsMethod;
export const OPTIONS = rejectVisualIntentsMethod;
