import { MediaUpload } from '../../../../../components/media-upload';

export const dynamic = 'force-dynamic';

/** Roadmap 103: /admin/media/upload – own media into quarantine; the media worker checks them. */
export default function AdminMediaUploadPage() {
  return <MediaUpload />;
}
