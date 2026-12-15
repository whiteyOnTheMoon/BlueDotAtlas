import type { NextRequest } from 'next/server';
import {
  getLifecycleRoute,
  moveLifecycleRoute,
  rejectLifecycleMethod,
} from '../../../../../../lib/project-lifecycle-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getLifecycleRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  moveLifecycleRoute(request, params);
export const PUT = rejectLifecycleMethod;
export const PATCH = rejectLifecycleMethod;
export const DELETE = rejectLifecycleMethod;
export const OPTIONS = rejectLifecycleMethod;
