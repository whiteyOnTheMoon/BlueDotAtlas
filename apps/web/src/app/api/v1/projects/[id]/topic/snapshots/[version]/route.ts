import type { NextRequest } from 'next/server';
import {
  readTopicSnapshotRoute,
  rejectSnapshotMethod,
} from '../../../../../../../../lib/topic-snapshot-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; version: string }> };

export const GET = (request: NextRequest, { params }: Context) =>
  readTopicSnapshotRoute(request, params);
export const POST = rejectSnapshotMethod;
export const PUT = rejectSnapshotMethod;
export const PATCH = rejectSnapshotMethod;
export const DELETE = rejectSnapshotMethod;
export const OPTIONS = rejectSnapshotMethod;
