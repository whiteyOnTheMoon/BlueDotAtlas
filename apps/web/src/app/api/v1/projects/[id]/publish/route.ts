import type { NextRequest } from 'next/server';
import {
  readPublishRoute,
  rejectPublishMethod,
  savePublishRoute,
} from '../../../../../../lib/publish-package-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => readPublishRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  savePublishRoute(request, params);
export const PUT = rejectPublishMethod;
export const PATCH = rejectPublishMethod;
export const DELETE = rejectPublishMethod;
export const OPTIONS = rejectPublishMethod;
