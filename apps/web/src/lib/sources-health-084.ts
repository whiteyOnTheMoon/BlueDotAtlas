import {
  feedFormatChanged,
  sourceHealthState,
  type SourceHealthState,
} from '@bluedotatlas/core/sources';
import { openDatabase, sourceHealth, type SourceHealthRow } from '@bluedotatlas/db/api';

/**
 * Roadmap 084: source health for /admin/sources and the dashboard alert. Read-only; a
 * database outage becomes an explicit "unavailable" state, never a silent empty list.
 */
export type SourceHealthItem = SourceHealthRow & {
  state: SourceHealthState;
  formatChange: { from: string; to: string } | null;
};

export type SourceHealthSummary = {
  items: SourceHealthItem[];
  counts: Record<SourceHealthState, number>;
  /** Sources that need attention: failing, overdue or with a changed feed format. */
  attention: number;
};

export function summarize(rows: SourceHealthRow[], now = new Date()): SourceHealthSummary {
  const counts: Record<SourceHealthState, number> = {
    ok: 0,
    failing: 0,
    overdue: 0,
    never: 0,
    inactive: 0,
  };
  const items = rows.map((row) => {
    const state = sourceHealthState(row, now);
    counts[state]++;
    return { ...row, state, formatChange: feedFormatChanged(row.runs) };
  });
  const attention = items.filter(
    (i) => i.state === 'failing' || i.state === 'overdue' || (i.active && i.formatChange),
  ).length;
  return { items, counts, attention };
}

export async function loadSourceHealth(): Promise<SourceHealthSummary | { error: 'unavailable' }> {
  try {
    const connection = openDatabase();
    try {
      return summarize(await sourceHealth(connection, 5));
    } finally {
      await connection.pool.end();
    }
  } catch {
    return { error: 'unavailable' };
  }
}
