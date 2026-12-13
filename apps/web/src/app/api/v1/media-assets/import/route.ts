import { importMediaRoute, rejectImportMethod } from '../../../../../lib/media-search-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = importMediaRoute;
export const GET = rejectImportMethod;
export const PUT = rejectImportMethod;
export const PATCH = rejectImportMethod;
export const DELETE = rejectImportMethod;
export const OPTIONS = rejectImportMethod;
