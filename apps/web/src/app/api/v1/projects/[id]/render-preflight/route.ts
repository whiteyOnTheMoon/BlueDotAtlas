import type { NextRequest } from 'next/server';
import {
  getRenderPreflightRoute,
  rejectRenderPreflightMethod,
} from '../../../../../../lib/render-preflight-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getRenderPreflightRoute(request, params);
export const POST = rejectRenderPreflightMethod;
export const PUT = rejectRenderPreflightMethod;
export const PATCH = rejectRenderPreflightMethod;
export const DELETE = rejectRenderPreflightMethod;
export const OPTIONS = rejectRenderPreflightMethod;
