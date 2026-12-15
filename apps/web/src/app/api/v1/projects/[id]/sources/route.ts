import type { NextRequest } from 'next/server';
import {
  getProjectSourcesRoute,
  rejectProjectSourcesMethod,
} from '../../../../../../lib/project-sources-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getProjectSourcesRoute(request, params);
export const POST = rejectProjectSourcesMethod;
export const PUT = rejectProjectSourcesMethod;
export const PATCH = rejectProjectSourcesMethod;
export const DELETE = rejectProjectSourcesMethod;
export const OPTIONS = rejectProjectSourcesMethod;
