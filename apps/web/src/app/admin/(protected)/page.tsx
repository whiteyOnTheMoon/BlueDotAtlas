import { AdminDashboard } from '../../../components/admin-dashboard';
import { loadDashboard } from '../../../lib/dashboard-068';

export const dynamic = 'force-dynamic';

export default async function AdminHome() {
  const data = await loadDashboard();
  return 'error' in data ? (
    <AdminDashboard cards={[]} unavailable />
  ) : (
    <AdminDashboard cards={data.cards} />
  );
}
