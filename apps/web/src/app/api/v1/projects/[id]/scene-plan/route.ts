import type { NextRequest } from 'next/server';
import {
  getScenePlanRoute,
  rejectScenePlanMethod,
  saveScenePlanRoute,
} from '../../../../../../lib/scene-director-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getScenePlanRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  saveScenePlanRoute(request, params);
export const PUT = rejectScenePlanMethod;
export const PATCH = rejectScenePlanMethod;
export const DELETE = rejectScenePlanMethod;
export const OPTIONS = rejectScenePlanMethod;
