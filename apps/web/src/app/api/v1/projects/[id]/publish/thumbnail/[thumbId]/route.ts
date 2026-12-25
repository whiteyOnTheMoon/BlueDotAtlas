import type { NextRequest } from 'next/server';
import {
  readThumbnailRoute,
  rejectThumbnailFileMethod,
} from '../../../../../../../../lib/publish-package-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; thumbId: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readThumbnailRoute(request, params);
export const POST = rejectThumbnailFileMethod;
export const PUT = rejectThumbnailFileMethod;
export const PATCH = rejectThumbnailFileMethod;
export const DELETE = rejectThumbnailFileMethod;
export const OPTIONS = rejectThumbnailFileMethod;
