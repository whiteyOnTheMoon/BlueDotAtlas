import type { NextRequest } from 'next/server';
import { rejectSourceTestMethod, testSourceRoute } from '../../../../../../lib/sources-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = (request: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  testSourceRoute(request, params);
export const GET = rejectSourceTestMethod;
export const PUT = rejectSourceTestMethod;
export const PATCH = rejectSourceTestMethod;
export const DELETE = rejectSourceTestMethod;
export const OPTIONS = rejectSourceTestMethod;
