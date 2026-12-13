import type { NextRequest } from 'next/server';
import {
  readOutlineVersionRoute,
  rejectOutlineVersionMethod,
} from '../../../../../../../../lib/outline-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; version: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readOutlineVersionRoute(request, params);
export const POST = rejectOutlineVersionMethod;
export const PUT = rejectOutlineVersionMethod;
export const PATCH = rejectOutlineVersionMethod;
export const DELETE = rejectOutlineVersionMethod;
export const OPTIONS = rejectOutlineVersionMethod;
