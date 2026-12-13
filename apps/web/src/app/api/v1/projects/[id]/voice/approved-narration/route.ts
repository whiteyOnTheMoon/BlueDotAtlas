import type { NextRequest } from 'next/server';
import {
  readApprovedNarrationRoute,
  rejectApprovedNarrationMethod,
} from '../../../../../../../lib/voice-approval-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readApprovedNarrationRoute(request, params);
export const POST = rejectApprovedNarrationMethod;
export const PUT = rejectApprovedNarrationMethod;
export const PATCH = rejectApprovedNarrationMethod;
export const DELETE = rejectApprovedNarrationMethod;
export const OPTIONS = rejectApprovedNarrationMethod;
