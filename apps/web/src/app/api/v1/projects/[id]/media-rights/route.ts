import type { NextRequest } from 'next/server';
import {
  listProjectMediaRightsRoute,
  rejectProjectMediaRightsListMethod,
} from '../../../../../../lib/project-media-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  listProjectMediaRightsRoute(request, params);
export const POST = rejectProjectMediaRightsListMethod;
export const PUT = rejectProjectMediaRightsListMethod;
export const PATCH = rejectProjectMediaRightsListMethod;
export const DELETE = rejectProjectMediaRightsListMethod;
export const OPTIONS = rejectProjectMediaRightsListMethod;
