import type { NextRequest } from 'next/server';
import {
  readResearchBriefRoute,
  rejectResearchBriefMethod,
} from '../../../../../../lib/research-brief-093';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readResearchBriefRoute(request, params);
export const POST = rejectResearchBriefMethod;
export const PUT = rejectResearchBriefMethod;
export const PATCH = rejectResearchBriefMethod;
export const DELETE = rejectResearchBriefMethod;
export const OPTIONS = rejectResearchBriefMethod;
