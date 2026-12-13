import type { NextRequest } from 'next/server';
import { patchClaimRoute, readClaimRoute, rejectClaimMethod } from '../../../../../lib/claims-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => readClaimRoute(request, params);
export const PATCH = (request: NextRequest, { params }: Context) =>
  patchClaimRoute(request, params);
export const POST = rejectClaimMethod;
export const PUT = rejectClaimMethod;
export const DELETE = rejectClaimMethod;
export const OPTIONS = rejectClaimMethod;
