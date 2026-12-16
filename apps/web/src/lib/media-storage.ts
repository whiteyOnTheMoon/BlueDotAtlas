import { LocalStorage } from '@bluedotatlas/storage';

/**
 * Read-only view of the private media root (047 admin preview, 066 public player).
 * VPS: the bind-mounted /bda-media (compose.render-046.yml). CI: an isolated test root.
 */
export async function openVideoStorage(): Promise<LocalStorage> {
  if (
    process.env.BDA_RENDER_046_VPS_PILOT_FILM === 'TRUE' ||
    process.env.BDA_RENDER_046_VPS_SYNTHETIC === 'TRUE' ||
    process.env.BDA_STUDIO_RENDER_137 === 'TRUE'
  ) {
    return LocalStorage.openRender046VpsReadRoot('/bda-media');
  }
  const root = process.env.BDA_046_TEST_STORAGE_ROOT;
  if (!root) throw new Error('047 test storage root missing');
  return LocalStorage.openIsolatedTestRoot(root);
}
