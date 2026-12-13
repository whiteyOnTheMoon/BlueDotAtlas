import type { NextRequest } from 'next/server';
import {
  putProjectTopicRoute,
  readProjectTopicRoute,
  rejectProjectTopicMethod,
} from '../../../../../../lib/project-topic-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readProjectTopicRoute(request, params);
export const PUT = (request: NextRequest, { params }: Context) =>
  putProjectTopicRoute(request, params);
export const POST = rejectProjectTopicMethod;
export const PATCH = rejectProjectTopicMethod;
export const DELETE = rejectProjectTopicMethod;
export const OPTIONS = rejectProjectTopicMethod;
