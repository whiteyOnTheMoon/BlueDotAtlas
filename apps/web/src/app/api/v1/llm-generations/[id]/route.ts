import type { NextRequest } from 'next/server';
import {
  readLlmGenerationRoute,
  rejectLlmGenerationsMethod,
} from '../../../../../lib/llm-generations-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readLlmGenerationRoute(request, params);
export const POST = rejectLlmGenerationsMethod;
export const PUT = rejectLlmGenerationsMethod;
export const PATCH = rejectLlmGenerationsMethod;
export const DELETE = rejectLlmGenerationsMethod;
export const OPTIONS = rejectLlmGenerationsMethod;
