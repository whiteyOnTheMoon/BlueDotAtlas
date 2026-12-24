import type { NextRequest } from 'next/server';
import {
  readGuidedResearchRoute,
  rejectGuidedResearchMethod,
} from '../../../../../../lib/guided-research-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readGuidedResearchRoute(request, params);
export const POST = rejectGuidedResearchMethod;
export const PUT = rejectGuidedResearchMethod;
export const PATCH = rejectGuidedResearchMethod;
export const DELETE = rejectGuidedResearchMethod;
export const OPTIONS = rejectGuidedResearchMethod;
