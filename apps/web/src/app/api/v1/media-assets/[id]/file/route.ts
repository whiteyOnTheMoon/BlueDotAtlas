import type { NextRequest } from 'next/server';
import {
  mediaAssetFileRoute,
  rejectMediaAssetFileMethod,
} from '../../../../../../lib/project-media-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  mediaAssetFileRoute(request, params);
export const HEAD = (request: NextRequest, { params }: Context) =>
  mediaAssetFileRoute(request, params);
export const POST = rejectMediaAssetFileMethod;
export const PUT = rejectMediaAssetFileMethod;
export const PATCH = rejectMediaAssetFileMethod;
export const DELETE = rejectMediaAssetFileMethod;
export const OPTIONS = rejectMediaAssetFileMethod;
