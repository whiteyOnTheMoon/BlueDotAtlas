import { AdminDashboard, type SourceAlert } from '../../../components/admin-dashboard';
import { loadDashboard } from '../../../lib/dashboard-068';
import { loadSourceHealth } from '../../../lib/sources-health-084';

export const dynamic = 'force-dynamic';

export default async function AdminHome() {
  const [data, health] = await Promise.all([loadDashboard(), loadSourceHealth()]);
  const sources: SourceAlert =
    'error' in health
      ? 'unavailable'
      : {
          attention: health.attention,
          failing: health.counts.failing,
          overdue: health.counts.overdue,
        };
  return 'error' in data ? (
    <AdminDashboard cards={[]} unavailable sources={sources} />
  ) : (
    <AdminDashboard cards={data.cards} sources={sources} />
  );
}
