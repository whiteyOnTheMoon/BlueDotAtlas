import type { NextRequest } from 'next/server';
import {
  rejectAudioQaMethod,
  runAudioQaRoute,
} from '../../../../../../../../../../lib/narration-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; takeId: string }> };

export const POST = (request: NextRequest, { params }: Context) => runAudioQaRoute(request, params);
export const GET = rejectAudioQaMethod;
export const PUT = rejectAudioQaMethod;
export const PATCH = rejectAudioQaMethod;
export const DELETE = rejectAudioQaMethod;
export const OPTIONS = rejectAudioQaMethod;
