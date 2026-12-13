import { createClaimRoute, listClaimsRoute, rejectClaimsMethod } from '../../../../lib/claims-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listClaimsRoute;
export const POST = createClaimRoute;
export const PUT = rejectClaimsMethod;
export const PATCH = rejectClaimsMethod;
export const DELETE = rejectClaimsMethod;
export const OPTIONS = rejectClaimsMethod;
