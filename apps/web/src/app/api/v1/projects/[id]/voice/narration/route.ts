import type { NextRequest } from 'next/server';
import {
  createNarrationRoute,
  readNarrationRoute,
  rejectNarrationMethod,
} from '../../../../../../../lib/narration-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readNarrationRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  createNarrationRoute(request, params);
export const PUT = rejectNarrationMethod;
export const PATCH = rejectNarrationMethod;
export const DELETE = rejectNarrationMethod;
export const OPTIONS = rejectNarrationMethod;
