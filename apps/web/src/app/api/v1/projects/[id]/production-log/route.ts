import type { NextRequest } from 'next/server';
import {
  getProductionLogRoute,
  rejectProductionLogMethod,
} from '../../../../../../lib/production-log-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getProductionLogRoute(request, params);
export const POST = rejectProductionLogMethod;
export const PUT = rejectProductionLogMethod;
export const PATCH = rejectProductionLogMethod;
export const DELETE = rejectProductionLogMethod;
export const OPTIONS = rejectProductionLogMethod;
