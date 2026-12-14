import type { NextRequest } from 'next/server';
import {
  decideProjectMediaRoute,
  listProjectMediaRoute,
  rejectProjectMediaMethod,
} from '../../../../../../lib/project-media-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  listProjectMediaRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  decideProjectMediaRoute(request, params);
export const PUT = rejectProjectMediaMethod;
export const PATCH = rejectProjectMediaMethod;
export const DELETE = rejectProjectMediaMethod;
export const OPTIONS = rejectProjectMediaMethod;
