import type { NextRequest } from 'next/server';
import {
  rejectRenderActionMethod,
  renderActionRoute,
} from '../../../../../../../../lib/studio-render-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; jobId: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  renderActionRoute(request, params, 'cancel');
export const GET = rejectRenderActionMethod;
export const PUT = rejectRenderActionMethod;
export const PATCH = rejectRenderActionMethod;
export const DELETE = rejectRenderActionMethod;
export const OPTIONS = rejectRenderActionMethod;
