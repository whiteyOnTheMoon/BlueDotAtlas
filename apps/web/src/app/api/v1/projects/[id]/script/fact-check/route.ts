import type { NextRequest } from 'next/server';
import { readFactCheckRoute, rejectFactCheckMethod } from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readFactCheckRoute(request, params);
export const POST = rejectFactCheckMethod;
export const PUT = rejectFactCheckMethod;
export const PATCH = rejectFactCheckMethod;
export const DELETE = rejectFactCheckMethod;
export const OPTIONS = rejectFactCheckMethod;
