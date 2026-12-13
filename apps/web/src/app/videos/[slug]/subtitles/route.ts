import type { NextRequest } from 'next/server';
import { publicMethodDenied, servePublicVideoFile } from '../../../../lib/public-video';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest, { params }: { params: Promise<{ slug: string }> }) =>
  servePublicVideoFile(request, params, 'subtitles');
export const HEAD = GET;
export const POST = publicMethodDenied;
export const PUT = publicMethodDenied;
export const PATCH = publicMethodDenied;
export const DELETE = publicMethodDenied;
export const OPTIONS = publicMethodDenied;
