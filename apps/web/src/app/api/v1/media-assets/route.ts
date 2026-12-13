import {
  createMediaAssetRoute,
  listMediaAssetsRoute,
  rejectMediaAssetsMethod,
} from '../../../../lib/media-assets-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listMediaAssetsRoute;
export const POST = createMediaAssetRoute;
export const PUT = rejectMediaAssetsMethod;
export const PATCH = rejectMediaAssetsMethod;
export const DELETE = rejectMediaAssetsMethod;
export const OPTIONS = rejectMediaAssetsMethod;
