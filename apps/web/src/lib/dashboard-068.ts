import { listDashboard, openDatabase, type DashboardCard } from '@bluedotatlas/db/api';

export const DASHBOARD_LIMIT = 48;

/**
 * Roadmap 068: server-side read of the project cards for /admin. Read-only; a database
 * outage becomes a friendly empty state instead of an error page.
 */
export async function loadDashboard(): Promise<
  { cards: DashboardCard[] } | { error: 'unavailable' }
> {
  try {
    const connection = openDatabase();
    try {
      return { cards: await listDashboard(connection, { limit: DASHBOARD_LIMIT, offset: 0 }) };
    } finally {
      await connection.pool.end();
    }
  } catch {
    return { error: 'unavailable' };
  }
}

/** Absolute date and time in UTC, e.g. "13 Dec 2026, 14:05 UTC". */
export function changedLabel(date: Date) {
  return (
    date.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }) + ' UTC'
  );
}
