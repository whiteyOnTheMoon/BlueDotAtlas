import type { NextRequest } from 'next/server';
import {
  rejectSceneSelectionMethod,
  sceneSelectionRoute,
} from '../../../../../../../lib/media-selection-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  sceneSelectionRoute(request, params);
export const GET = rejectSceneSelectionMethod;
export const PUT = rejectSceneSelectionMethod;
export const PATCH = rejectSceneSelectionMethod;
export const DELETE = rejectSceneSelectionMethod;
export const OPTIONS = rejectSceneSelectionMethod;
