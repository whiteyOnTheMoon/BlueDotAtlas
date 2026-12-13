import type { NextRequest } from 'next/server';
import {
  acceptTopicUpdatesRoute,
  listTopicSnapshotsRoute,
  rejectSnapshotsMethod,
} from '../../../../../../../lib/topic-snapshot-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  listTopicSnapshotsRoute(request, params);
export const POST = (request: NextRequest, { params }: Context) =>
  acceptTopicUpdatesRoute(request, params);
export const PUT = rejectSnapshotsMethod;
export const PATCH = rejectSnapshotsMethod;
export const DELETE = rejectSnapshotsMethod;
export const OPTIONS = rejectSnapshotsMethod;
