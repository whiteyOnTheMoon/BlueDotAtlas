import type { NextRequest } from 'next/server';
import {
  extractFactsRoute,
  rejectExtractFactsMethod,
} from '../../../../../../../lib/fact-extraction-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Reading up to three pages and one LLM call can take a while.
export const maxDuration = 180;

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  extractFactsRoute(request, params);
export const GET = rejectExtractFactsMethod;
export const PUT = rejectExtractFactsMethod;
export const PATCH = rejectExtractFactsMethod;
export const DELETE = rejectExtractFactsMethod;
export const OPTIONS = rejectExtractFactsMethod;
