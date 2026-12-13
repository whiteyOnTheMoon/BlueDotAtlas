import type { NextRequest } from 'next/server';
import {
  decideVoiceApprovalRoute,
  readVoiceApprovalRoute,
  rejectVoiceApprovalMethod,
} from '../../../../../../../lib/voice-approval-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readVoiceApprovalRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  decideVoiceApprovalRoute(request, params);
export const PUT = rejectVoiceApprovalMethod;
export const PATCH = rejectVoiceApprovalMethod;
export const DELETE = rejectVoiceApprovalMethod;
export const OPTIONS = rejectVoiceApprovalMethod;
