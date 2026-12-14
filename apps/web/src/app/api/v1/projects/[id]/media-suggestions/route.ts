import type { NextRequest } from 'next/server';
import {
  getMediaSuggestionsRoute,
  rejectMediaSuggestionsMethod,
  runMediaSuggestionsRoute,
} from '../../../../../../lib/media-suggestions-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Up to six queries against every enabled provider.
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getMediaSuggestionsRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  runMediaSuggestionsRoute(request, params);
export const PUT = rejectMediaSuggestionsMethod;
export const PATCH = rejectMediaSuggestionsMethod;
export const DELETE = rejectMediaSuggestionsMethod;
export const OPTIONS = rejectMediaSuggestionsMethod;
