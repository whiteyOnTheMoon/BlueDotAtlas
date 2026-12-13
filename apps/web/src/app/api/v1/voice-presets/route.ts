import type { NextRequest } from 'next/server';
import { readVoicePresetsRoute, rejectVoicePresetsMethod } from '../../../../lib/voice-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) => readVoicePresetsRoute(request);
export const POST = rejectVoicePresetsMethod;
export const PUT = rejectVoicePresetsMethod;
export const PATCH = rejectVoicePresetsMethod;
export const DELETE = rejectVoicePresetsMethod;
export const OPTIONS = rejectVoicePresetsMethod;
