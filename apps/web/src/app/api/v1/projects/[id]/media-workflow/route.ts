import type { NextRequest } from 'next/server';
import {
  getMediaWorkflowRoute,
  rejectMediaWorkflowMethod,
  runMediaWorkflowRoute,
} from '../../../../../../lib/media-workflow-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  getMediaWorkflowRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  runMediaWorkflowRoute(request, params);
export const PUT = rejectMediaWorkflowMethod;
export const PATCH = rejectMediaWorkflowMethod;
export const DELETE = rejectMediaWorkflowMethod;
export const OPTIONS = rejectMediaWorkflowMethod;
