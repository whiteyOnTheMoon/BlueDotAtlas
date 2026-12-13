import type { NextRequest } from 'next/server';
import {
  createVoicePreviewRoute,
  readVoicePreviewsRoute,
  rejectVoicePreviewsMethod,
} from '../../../../../../../lib/voice-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readVoicePreviewsRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  createVoicePreviewRoute(request, params);
export const PUT = rejectVoicePreviewsMethod;
export const PATCH = rejectVoicePreviewsMethod;
export const DELETE = rejectVoicePreviewsMethod;
export const OPTIONS = rejectVoicePreviewsMethod;
