import {
  listMediaUploadsRoute,
  rejectUploadMethod,
  uploadMediaRoute,
} from '../../../../lib/media-upload-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = listMediaUploadsRoute;
export const POST = uploadMediaRoute;
export const PUT = rejectUploadMethod;
export const PATCH = rejectUploadMethod;
export const DELETE = rejectUploadMethod;
export const OPTIONS = rejectUploadMethod;
