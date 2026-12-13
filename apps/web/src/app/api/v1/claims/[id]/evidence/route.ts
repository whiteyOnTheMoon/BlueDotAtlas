import type { NextRequest } from 'next/server';
import { addEvidenceRoute, rejectEvidenceMethod } from '../../../../../../lib/claims-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  addEvidenceRoute(request, params);
export const GET = rejectEvidenceMethod;
export const PUT = rejectEvidenceMethod;
export const PATCH = rejectEvidenceMethod;
export const DELETE = rejectEvidenceMethod;
export const OPTIONS = rejectEvidenceMethod;
