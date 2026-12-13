import {
  listTopicClustersRoute,
  rejectTopicClustersMethod,
} from '../../../../lib/topic-clusters-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listTopicClustersRoute;
export const POST = rejectTopicClustersMethod;
export const PUT = rejectTopicClustersMethod;
export const PATCH = rejectTopicClustersMethod;
export const DELETE = rejectTopicClustersMethod;
export const OPTIONS = rejectTopicClustersMethod;
