import type { NextRequest } from 'next/server';
import {
  readScriptVersionRoute,
  rejectScriptVersionMethod,
} from '../../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; version: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readScriptVersionRoute(request, params);
export const POST = rejectScriptVersionMethod;
export const PUT = rejectScriptVersionMethod;
export const PATCH = rejectScriptVersionMethod;
export const DELETE = rejectScriptVersionMethod;
export const OPTIONS = rejectScriptVersionMethod;
