import type { NextRequest } from 'next/server';
import {
  getDependenciesRoute,
  rejectDependenciesMethod,
} from '../../../../../../lib/dependencies-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getDependenciesRoute(request, params);
export const POST = rejectDependenciesMethod;
export const PUT = rejectDependenciesMethod;
export const PATCH = rejectDependenciesMethod;
export const DELETE = rejectDependenciesMethod;
export const OPTIONS = rejectDependenciesMethod;
