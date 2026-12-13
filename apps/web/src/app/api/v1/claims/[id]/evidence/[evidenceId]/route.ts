import type { NextRequest } from 'next/server';
import {
  rejectEvidenceItemMethod,
  withdrawEvidenceRoute,
} from '../../../../../../../lib/claims-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; evidenceId: string }> };

export const PATCH = (request: NextRequest, { params }: Context) =>
  withdrawEvidenceRoute(request, params);
export const GET = rejectEvidenceItemMethod;
export const POST = rejectEvidenceItemMethod;
export const PUT = rejectEvidenceItemMethod;
export const DELETE = rejectEvidenceItemMethod;
export const OPTIONS = rejectEvidenceItemMethod;
