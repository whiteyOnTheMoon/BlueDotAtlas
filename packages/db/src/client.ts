import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export function databaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url || !url.trim())
    throw new Error('DATABASE_URL is required for server-side database access');
  return url;
}

type Database = { pool: Pool; db: ReturnType<typeof drizzle<typeof schema>> };
const SHARED = Symbol.for('bluedotatlas.db.shared');
const registry = globalThis as typeof globalThis & { [SHARED]?: Map<string, Database> };

/**
 * Server-only DB access; callers must always close it (`pool.end()`).
 *
 * Workers and scripts get their own pool (max two connections). Inside the Next.js server
 * (NEXT_RUNTIME=nodejs) every request used to open a fresh pool: proxy, admin check and data
 * each connected anew, so a page firing several requests at once opened a burst of connections
 * that timed out on the small VPS (0.25 CPU database, issue #368). There one long-lived pool
 * per process is shared (max 6, idle connections kept 30 s, 15 s connect timeout); its
 * `end()` is a no-op, so the existing callers stay unchanged.
 */
export function openDatabase(connectionString = databaseUrl()): Database {
  if (process.env.NEXT_RUNTIME !== 'nodejs') {
    const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 });
    return { pool, db: drizzle({ client: pool, schema }) };
  }
  const shared = (registry[SHARED] ??= new Map());
  let entry = shared.get(connectionString);
  if (!entry) {
    const real = new Pool({
      connectionString,
      max: 6,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
    // An idle client that loses its connection must not crash the server.
    real.on('error', () => {});
    const pool = new Proxy(real, {
      get(target, prop) {
        if (prop === 'end') return async () => {};
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    entry = { pool, db: drizzle({ client: real, schema }) };
    shared.set(connectionString, entry);
  }
  return entry;
}
