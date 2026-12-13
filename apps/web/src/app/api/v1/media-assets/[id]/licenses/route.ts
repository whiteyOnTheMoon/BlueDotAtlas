import type { NextRequest } from 'next/server';
import {
  listAssetLicensesRoute,
  recordAssetLicenseRoute,
  rejectAssetLicensesMethod,
} from '../../../../../../lib/media-assets-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  listAssetLicensesRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  recordAssetLicenseRoute(request, params);
export const PUT = rejectAssetLicensesMethod;
export const PATCH = rejectAssetLicensesMethod;
export const DELETE = rejectAssetLicensesMethod;
export const OPTIONS = rejectAssetLicensesMethod;
