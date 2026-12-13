import { listMediaProvidersRoute, rejectReadOnly } from '../../../../lib/media-search-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listMediaProvidersRoute;
export const POST = rejectReadOnly;
export const PUT = rejectReadOnly;
export const PATCH = rejectReadOnly;
export const DELETE = rejectReadOnly;
export const OPTIONS = rejectReadOnly;
