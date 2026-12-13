import { rejectSourceHealthMethod, sourceHealthRoute } from '../../../../../lib/sources-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = sourceHealthRoute;
export const POST = rejectSourceHealthMethod;
export const PUT = rejectSourceHealthMethod;
export const PATCH = rejectSourceHealthMethod;
export const DELETE = rejectSourceHealthMethod;
export const OPTIONS = rejectSourceHealthMethod;
