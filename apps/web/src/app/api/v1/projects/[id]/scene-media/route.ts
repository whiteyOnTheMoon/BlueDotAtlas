import type { NextRequest } from 'next/server';
import {
  getSceneMediaRoute,
  rejectSceneMediaMethod,
  runSceneMediaRoute,
} from '../../../../../../lib/scene-media-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Up to twelve queries against every enabled provider.
export const maxDuration = 180;

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getSceneMediaRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  runSceneMediaRoute(request, params);
export const PUT = rejectSceneMediaMethod;
export const PATCH = rejectSceneMediaMethod;
export const DELETE = rejectSceneMediaMethod;
export const OPTIONS = rejectSceneMediaMethod;
