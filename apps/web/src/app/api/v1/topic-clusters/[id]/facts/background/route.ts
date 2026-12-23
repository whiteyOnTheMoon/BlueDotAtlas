import type { NextRequest } from 'next/server';
import {
  backgroundFactsRoute,
  rejectExtractFactsMethod,
} from '../../../../../../../lib/fact-extraction-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// One suggestion call, up to ten page reads and one extraction call.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export const POST = (request: NextRequest, { params }: Context) =>
  backgroundFactsRoute(request, params);
export const GET = rejectExtractFactsMethod;
export const PUT = rejectExtractFactsMethod;
export const PATCH = rejectExtractFactsMethod;
export const DELETE = rejectExtractFactsMethod;
export const OPTIONS = rejectExtractFactsMethod;
