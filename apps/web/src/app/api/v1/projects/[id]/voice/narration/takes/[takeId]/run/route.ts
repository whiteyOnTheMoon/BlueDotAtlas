import type { NextRequest } from 'next/server';
import {
  rejectNarrationStepMethod,
  runNarrationStepRoute,
} from '../../../../../../../../../../lib/narration-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Context = { params: Promise<{ id: string; takeId: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  runNarrationStepRoute(request, params);
export const GET = rejectNarrationStepMethod;
export const PUT = rejectNarrationStepMethod;
export const PATCH = rejectNarrationStepMethod;
export const DELETE = rejectNarrationStepMethod;
export const OPTIONS = rejectNarrationStepMethod;
