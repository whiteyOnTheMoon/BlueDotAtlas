import type { NextRequest } from 'next/server';
import { mediaItemRoute, rejectReadOnly } from '../../../../../../lib/media-search-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ provider: string; assetId: string }> };

export const GET = (request: NextRequest, { params }: Context) => mediaItemRoute(request, params);
export const POST = rejectReadOnly;
export const PUT = rejectReadOnly;
export const PATCH = rejectReadOnly;
export const DELETE = rejectReadOnly;
export const OPTIONS = rejectReadOnly;
