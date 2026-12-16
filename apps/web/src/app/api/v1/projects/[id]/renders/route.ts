import type { NextRequest } from 'next/server';
import {
  getRendersRoute,
  rejectRendersMethod,
  startRenderRoute,
} from '../../../../../../lib/studio-render-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => getRendersRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  startRenderRoute(request, params);
export const PUT = rejectRendersMethod;
export const PATCH = rejectRendersMethod;
export const DELETE = rejectRendersMethod;
export const OPTIONS = rejectRendersMethod;
