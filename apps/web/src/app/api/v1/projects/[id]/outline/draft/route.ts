import type { NextRequest } from 'next/server';
import { draftOutlineRoute, rejectOutlineActionMethod } from '../../../../../../../lib/outline-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  draftOutlineRoute(request, params);
export const GET = rejectOutlineActionMethod;
export const PUT = rejectOutlineActionMethod;
export const PATCH = rejectOutlineActionMethod;
export const DELETE = rejectOutlineActionMethod;
export const OPTIONS = rejectOutlineActionMethod;
