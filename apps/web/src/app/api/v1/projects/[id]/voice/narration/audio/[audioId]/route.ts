import type { NextRequest } from 'next/server';
import {
  readNarrationAudioRoute,
  rejectNarrationAudioMethod,
} from '../../../../../../../../../lib/narration-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; audioId: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readNarrationAudioRoute(request, params);
export const POST = rejectNarrationAudioMethod;
export const PUT = rejectNarrationAudioMethod;
export const PATCH = rejectNarrationAudioMethod;
export const DELETE = rejectNarrationAudioMethod;
export const OPTIONS = rejectNarrationAudioMethod;
