import type { NextRequest } from 'next/server';
import {
  projectMediaRightsHistoryRoute,
  recordProjectMediaRightsRoute,
  rejectProjectMediaRightsMethod,
} from '../../../../../../../../lib/project-media-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; assetId: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  projectMediaRightsHistoryRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  recordProjectMediaRightsRoute(request, params);
export const PUT = rejectProjectMediaRightsMethod;
export const PATCH = rejectProjectMediaRightsMethod;
export const DELETE = rejectProjectMediaRightsMethod;
export const OPTIONS = rejectProjectMediaRightsMethod;
