import type { NextRequest } from 'next/server';
import {
  getBriefRoute,
  saveBriefRoute,
  rejectBriefMethod,
} from '../../../../../../lib/project-brief-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) => getBriefRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) => saveBriefRoute(request, params);
export const PUT = rejectBriefMethod;
export const PATCH = rejectBriefMethod;
export const DELETE = rejectBriefMethod;
export const OPTIONS = rejectBriefMethod;
