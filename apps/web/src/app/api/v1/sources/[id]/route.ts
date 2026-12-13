import type { NextRequest } from 'next/server';
import {
  patchSourceRoute,
  readSourceRoute,
  rejectSourceDetailMethod,
} from '../../../../../lib/sources-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => readSourceRoute(request, params);
export const PATCH = (request: NextRequest, { params }: Context) =>
  patchSourceRoute(request, params);
export const PUT = rejectSourceDetailMethod;
export const POST = rejectSourceDetailMethod;
export const DELETE = rejectSourceDetailMethod;
export const OPTIONS = rejectSourceDetailMethod;
