import type { NextRequest } from 'next/server';
import {
  generateScriptRoute,
  rejectScriptGenerateMethod,
} from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  generateScriptRoute(request, params);
export const GET = rejectScriptGenerateMethod;
export const PUT = rejectScriptGenerateMethod;
export const PATCH = rejectScriptGenerateMethod;
export const DELETE = rejectScriptGenerateMethod;
export const OPTIONS = rejectScriptGenerateMethod;
