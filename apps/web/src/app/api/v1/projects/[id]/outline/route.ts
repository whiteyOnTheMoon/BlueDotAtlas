import type { NextRequest } from 'next/server';
import {
  readOutlineRoute,
  rejectOutlineMethod,
  saveOutlineRoute,
} from '../../../../../../lib/outline-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => readOutlineRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  saveOutlineRoute(request, params);
export const PUT = rejectOutlineMethod;
export const PATCH = rejectOutlineMethod;
export const DELETE = rejectOutlineMethod;
export const OPTIONS = rejectOutlineMethod;
