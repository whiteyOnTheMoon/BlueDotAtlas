import {
  createSourceRoute,
  listSourcesRoute,
  rejectSourceCollectionMethod,
} from '../../../../lib/sources-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listSourcesRoute;
export const POST = createSourceRoute;
export const PUT = rejectSourceCollectionMethod;
export const PATCH = rejectSourceCollectionMethod;
export const DELETE = rejectSourceCollectionMethod;
export const OPTIONS = rejectSourceCollectionMethod;
