import type { NextRequest } from 'next/server';
import {
  rejectThumbnailMethod,
  uploadThumbnailRoute,
} from '../../../../../../../lib/publish-package-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  uploadThumbnailRoute(request, params);
export const GET = rejectThumbnailMethod;
export const PUT = rejectThumbnailMethod;
export const PATCH = rejectThumbnailMethod;
export const DELETE = rejectThumbnailMethod;
export const OPTIONS = rejectThumbnailMethod;
