import type { NextRequest } from 'next/server';
import {
  readScriptDurationRoute,
  rejectScriptDurationMethod,
} from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readScriptDurationRoute(request, params);
export const POST = rejectScriptDurationMethod;
export const PUT = rejectScriptDurationMethod;
export const PATCH = rejectScriptDurationMethod;
export const DELETE = rejectScriptDurationMethod;
export const OPTIONS = rejectScriptDurationMethod;
