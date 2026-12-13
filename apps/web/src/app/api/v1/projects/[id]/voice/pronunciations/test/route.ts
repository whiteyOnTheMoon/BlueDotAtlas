import type { NextRequest } from 'next/server';
import {
  rejectPronunciationTestMethod,
  testPronunciationRoute,
} from '../../../../../../../../lib/voice-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  testPronunciationRoute(request, params);
export const GET = rejectPronunciationTestMethod;
export const PUT = rejectPronunciationTestMethod;
export const PATCH = rejectPronunciationTestMethod;
export const DELETE = rejectPronunciationTestMethod;
export const OPTIONS = rejectPronunciationTestMethod;
