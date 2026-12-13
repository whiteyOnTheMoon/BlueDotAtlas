import type { NextRequest } from 'next/server';
import {
  readScriptRoute,
  rejectScriptMethod,
  saveScriptRoute,
} from '../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => readScriptRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) => saveScriptRoute(request, params);
export const PUT = rejectScriptMethod;
export const PATCH = rejectScriptMethod;
export const DELETE = rejectScriptMethod;
export const OPTIONS = rejectScriptMethod;
