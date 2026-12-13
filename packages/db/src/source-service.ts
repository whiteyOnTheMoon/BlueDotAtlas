import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  parseSourceInput,
  sourceDto,
  type SourceDto,
  type SourceInput,
  type SourceRow,
} from '@bluedotatlas/core';
import { newsSources } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 075: news source register. Every function returns `SourceDto`, which
 * carries at most the NAME of a server-side key (`apiKey.ref`), never a value.
 * Input is validated by core before it reaches the database; the table checks
 * the same rules again.
 */
export type SourceRefusalReason = 'not_found' | 'name_taken';

export class SourceRefused extends Error {
  constructor(readonly reason: SourceRefusalReason) {
    super('Source change refused: ' + reason);
    this.name = 'SourceRefused';
  }
}

const columns = {
  id: newsSources.id,
  name: newsSources.name,
  kind: newsSources.kind,
  baseUrl: newsSources.baseUrl,
  apiKeyRef: newsSources.apiKeyRef,
  active: newsSources.active,
  fetchIntervalMinutes: newsSources.fetchIntervalMinutes,
  usageTerms: newsSources.usageTerms,
  lastSuccessAt: newsSources.lastSuccessAt,
  createdAt: newsSources.createdAt,
  updatedAt: newsSources.updatedAt,
};

const live = isNull(newsSources.deletedAt);

function nameTaken(error: unknown) {
  const pg = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
  const e = pg as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'news_sources_name_live_unique';
}

export async function listSources(
  { db }: ReturnTypeOfOpenDatabase,
  options: { activeOnly?: boolean } = {},
): Promise<SourceDto[]> {
  const rows = await db
    .select(columns)
    .from(newsSources)
    .where(options.activeOnly ? and(live, eq(newsSources.active, true)) : live)
    .orderBy(asc(sql`lower(${newsSources.name})`), asc(newsSources.id));
  return rows.map((row) => sourceDto(row as SourceRow));
}

export async function getSource(
  { db }: ReturnTypeOfOpenDatabase,
  id: string,
): Promise<SourceDto | null> {
  const [row] = await db
    .select(columns)
    .from(newsSources)
    .where(and(eq(newsSources.id, id), live));
  return row ? sourceDto(row as SourceRow) : null;
}

export async function createSource(
  { db }: ReturnTypeOfOpenDatabase,
  input: unknown,
): Promise<SourceDto> {
  const values = parseSourceInput(input);
  try {
    const [row] = await db.insert(newsSources).values(values).returning(columns);
    return sourceDto(row as SourceRow);
  } catch (error) {
    if (nameTaken(error)) throw new SourceRefused('name_taken');
    throw error;
  }
}

/** Partial update, validated against the stored row (e.g. activating an API source needs a key reference). */
export async function updateSource(
  conn: ReturnTypeOfOpenDatabase,
  id: string,
  patch: unknown,
): Promise<SourceDto> {
  return conn.db.transaction(async (tx) => {
    const [current] = await tx
      .select(columns)
      .from(newsSources)
      .where(and(eq(newsSources.id, id), live))
      .for('update');
    if (!current) throw new SourceRefused('not_found');
    const stored: SourceInput = {
      name: current.name,
      kind: current.kind,
      baseUrl: current.baseUrl,
      apiKeyRef: current.apiKeyRef,
      active: current.active,
      fetchIntervalMinutes: current.fetchIntervalMinutes,
      usageTerms: current.usageTerms,
    };
    const changes = parseSourceInput(patch, stored);
    if (Object.keys(changes).length === 0) return sourceDto(current as SourceRow);
    try {
      const [row] = await tx
        .update(newsSources)
        .set({
          ...changes,
          // 083: a new address starts fresh: no validators, no back-off, due at once.
          ...(changes.baseUrl !== undefined && changes.baseUrl !== current.baseUrl
            ? {
                etag: null,
                lastModified: null,
                nextFetchAt: null,
                failureCount: 0,
                lastErrorCode: null,
              }
            : {}),
          updatedAt: sql`now()`,
        })
        .where(eq(newsSources.id, id))
        .returning(columns);
      return sourceDto(row as SourceRow);
    } catch (error) {
      if (nameTaken(error)) throw new SourceRefused('name_taken');
      throw error;
    }
  });
}

export function setSourceActive(conn: ReturnTypeOfOpenDatabase, id: string, active: boolean) {
  return updateSource(conn, id, { active });
}

/** Soft delete: the row stays for later news-item provenance (085), the name becomes free again. */
export async function deleteSource({ db }: ReturnTypeOfOpenDatabase, id: string): Promise<void> {
  const rows = await db
    .update(newsSources)
    .set({ deletedAt: sql`now()`, active: false, updatedAt: sql`now()` })
    .where(and(eq(newsSources.id, id), live))
    .returning({ id: newsSources.id });
  if (rows.length === 0) throw new SourceRefused('not_found');
}

/** Called by the fetcher (077/083) after a successful fetch. */
export async function recordSourceSuccess(
  { db }: ReturnTypeOfOpenDatabase,
  id: string,
  at: Date = new Date(),
): Promise<void> {
  const rows = await db
    .update(newsSources)
    .set({ lastSuccessAt: at })
    .where(and(eq(newsSources.id, id), live))
    .returning({ id: newsSources.id });
  if (rows.length === 0) throw new SourceRefused('not_found');
}
