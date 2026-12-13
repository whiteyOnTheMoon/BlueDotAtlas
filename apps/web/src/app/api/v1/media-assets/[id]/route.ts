import type { NextRequest } from 'next/server';
import {
  patchMediaAssetRoute,
  readMediaAssetRoute,
  rejectMediaAssetMethod,
} from '../../../../../lib/media-assets-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readMediaAssetRoute(request, params);
export const PATCH = (request: NextRequest, { params }: Context) =>
  patchMediaAssetRoute(request, params);
export const POST = rejectMediaAssetMethod;
export const PUT = rejectMediaAssetMethod;
export const DELETE = rejectMediaAssetMethod;
export const OPTIONS = rejectMediaAssetMethod;
