import type { NextRequest } from 'next/server';
import {
  readPronunciationsRoute,
  rejectPronunciationsMethod,
  savePronunciationsRoute,
} from '../../../../../../../lib/voice-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readPronunciationsRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  savePronunciationsRoute(request, params);
export const PUT = rejectPronunciationsMethod;
export const PATCH = rejectPronunciationsMethod;
export const DELETE = rejectPronunciationsMethod;
export const OPTIONS = rejectPronunciationsMethod;
