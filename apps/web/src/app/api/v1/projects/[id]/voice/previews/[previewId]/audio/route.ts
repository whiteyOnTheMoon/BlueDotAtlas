import type { NextRequest } from 'next/server';
import {
  readVoicePreviewAudioRoute,
  rejectVoicePreviewAudioMethod,
} from '../../../../../../../../../lib/voice-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; previewId: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readVoicePreviewAudioRoute(request, params);
export const POST = rejectVoicePreviewAudioMethod;
export const PUT = rejectVoicePreviewAudioMethod;
export const PATCH = rejectVoicePreviewAudioMethod;
export const DELETE = rejectVoicePreviewAudioMethod;
export const OPTIONS = rejectVoicePreviewAudioMethod;
