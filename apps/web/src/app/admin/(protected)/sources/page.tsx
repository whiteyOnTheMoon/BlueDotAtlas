import { SourceHealthView } from '../../../../components/source-health';
import { loadSourceHealth } from '../../../../lib/sources-health-084';

export const dynamic = 'force-dynamic';

export default async function AdminSourcesPage() {
  const health = await loadSourceHealth();
  return 'error' in health ? (
    <SourceHealthView unavailable />
  ) : (
    <SourceHealthView health={health} />
  );
}
