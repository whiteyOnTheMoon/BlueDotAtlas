import type { NextRequest } from 'next/server';
import {
  readTopicClusterRoute,
  rejectTopicClustersMethod,
} from '../../../../../lib/topic-clusters-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readTopicClusterRoute(request, params);
export const POST = rejectTopicClustersMethod;
export const PUT = rejectTopicClustersMethod;
export const PATCH = rejectTopicClustersMethod;
export const DELETE = rejectTopicClustersMethod;
export const OPTIONS = rejectTopicClustersMethod;
