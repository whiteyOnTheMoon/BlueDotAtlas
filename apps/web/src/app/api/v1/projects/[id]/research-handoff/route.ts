import type { NextRequest } from 'next/server';
import {
  getResearchHandoffRoute,
  rejectResearchHandoffMethod,
} from '../../../../../../lib/research-handoff-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getResearchHandoffRoute(request, params);
export const POST = rejectResearchHandoffMethod;
export const PUT = rejectResearchHandoffMethod;
export const PATCH = rejectResearchHandoffMethod;
export const DELETE = rejectResearchHandoffMethod;
export const OPTIONS = rejectResearchHandoffMethod;
