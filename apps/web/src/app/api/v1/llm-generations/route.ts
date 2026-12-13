import {
  listLlmGenerationsRoute,
  rejectLlmGenerationsMethod,
} from '../../../../lib/llm-generations-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listLlmGenerationsRoute;
export const POST = rejectLlmGenerationsMethod;
export const PUT = rejectLlmGenerationsMethod;
export const PATCH = rejectLlmGenerationsMethod;
export const DELETE = rejectLlmGenerationsMethod;
export const OPTIONS = rejectLlmGenerationsMethod;
