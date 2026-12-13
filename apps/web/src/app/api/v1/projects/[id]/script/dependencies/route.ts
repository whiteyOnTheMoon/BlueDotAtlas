import type { NextRequest } from 'next/server';
import {
  recordScriptDependencyRoute,
  rejectScriptEditMethod,
} from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  recordScriptDependencyRoute(request, params);
export const GET = rejectScriptEditMethod;
export const PUT = rejectScriptEditMethod;
export const PATCH = rejectScriptEditMethod;
export const DELETE = rejectScriptEditMethod;
export const OPTIONS = rejectScriptEditMethod;
