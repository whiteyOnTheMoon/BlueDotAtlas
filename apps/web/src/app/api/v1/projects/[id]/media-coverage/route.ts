import type { NextRequest } from 'next/server';
import {
  getMediaCoverageRoute,
  recordFallbackRoute,
  rejectMediaCoverageMethod,
} from '../../../../../../lib/media-coverage-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getMediaCoverageRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  recordFallbackRoute(request, params);
export const PUT = rejectMediaCoverageMethod;
export const PATCH = rejectMediaCoverageMethod;
export const DELETE = rejectMediaCoverageMethod;
export const OPTIONS = rejectMediaCoverageMethod;
