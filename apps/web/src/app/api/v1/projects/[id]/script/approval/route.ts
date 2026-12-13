import type { NextRequest } from 'next/server';
import {
  readScriptApprovalRoute,
  recordScriptApprovalRoute,
  rejectScriptApprovalMethod,
} from '../../../../../../../lib/script-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readScriptApprovalRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  recordScriptApprovalRoute(request, params);
export const PUT = rejectScriptApprovalMethod;
export const PATCH = rejectScriptApprovalMethod;
export const DELETE = rejectScriptApprovalMethod;
export const OPTIONS = rejectScriptApprovalMethod;
