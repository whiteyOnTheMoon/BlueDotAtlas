import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import {
  createSource,
  deleteSource,
  getSource,
  listSources,
  migrateDatabase,
  newsSources,
  openDatabase,
  recordSourceSuccess,
  setSourceActive,
  SourceRefused,
  SourceValidationError,
  updateSource,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const refused = (reason: string) => (error: unknown) =>
  error instanceof SourceRefused && error.reason === reason;
const invalid = (field: string) => (error: unknown) =>
  error instanceof SourceValidationError && error.fields.includes(field as never);

// Synthetic marker that would be a disaster to see in any DTO.
const CANARY = 'SYNTHETIC-CANARY-075-' + 'x'.repeat(24);

test('075: sources are created, listed, edited, deactivated and soft deleted without exposing keys', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36).toUpperCase();
  try {
    const rss = await createSource(conn, {
      name: 'Test RSS ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/earth.rss',
      usageTerms: 'Synthetic test source; no real fetch.',
      active: true,
    });
    assert.equal(rss.active, true);
    assert.equal(rss.fetchIntervalMinutes, 360);
    assert.deepEqual(rss.apiKey, { status: 'none', ref: null });
    assert.equal(rss.lastSuccessAt, null);

    const ref = 'BDA_SOURCE_TEST_' + tag.replace(/[^A-Z0-9]/g, '');
    const api = await createSource(conn, {
      name: 'Test API ' + tag,
      kind: 'api',
      baseUrl: 'https://api.example.org/v1/events',
      apiKeyRef: ref,
      usageTerms: 'Synthetic API; key stays on the server.',
      fetchIntervalMinutes: 60,
    });
    assert.deepEqual(api.apiKey, { status: 'referenced', ref });

    // Raw key values are refused by validation …
    await assert.rejects(
      createSource(conn, {
        name: 'Leak ' + tag,
        kind: 'api',
        baseUrl: 'https://a.example.org/',
        usageTerms: 't',
        apiKeyRef: CANARY,
      }),
      invalid('apiKeyRef'),
    );
    await assert.rejects(
      createSource(conn, {
        name: 'Leak2 ' + tag,
        kind: 'api',
        baseUrl: 'https://a.example.org/',
        usageTerms: 't',
        apiKey: CANARY,
      }),
      invalid('unknownField'),
    );
    await assert.rejects(
      createSource(conn, {
        name: 'Leak3 ' + tag,
        kind: 'api',
        baseUrl: 'https://a.example.org/?api_key=' + CANARY,
        usageTerms: 't',
      }),
      invalid('baseUrlCredential'),
    );
    await assert.rejects(updateSource(conn, api.id, { apiKeyRef: CANARY }), invalid('apiKeyRef'));
    // … and again by the database itself.
    await assert.rejects(
      conn.db.insert(newsSources).values({
        name: 'Raw ' + tag,
        kind: 'api',
        baseUrl: 'https://a.example.org/',
        apiKeyRef: CANARY,
        usageTerms: 't',
      }),
      (e: unknown) =>
        JSON.stringify(e).includes('news_sources_api_key_ref_name_only') ||
        String((e as { cause?: unknown }).cause).includes('news_sources_api_key_ref_name_only'),
    );
    await assert.rejects(
      conn.db.insert(newsSources).values({
        name: 'Raw2 ' + tag,
        kind: 'rss',
        baseUrl: 'https://u:p@a.example.org/',
        usageTerms: 't',
      }),
    );

    // Unique names (case-insensitive) among live sources
    await assert.rejects(
      createSource(conn, {
        name: 'test rss ' + tag.toLowerCase(),
        kind: 'rss',
        baseUrl: 'https://b.example.org/',
        usageTerms: 't',
      }),
      refused('name_taken'),
    );

    // Edit and activation rules
    const edited = await updateSource(conn, rss.id, {
      fetchIntervalMinutes: 30,
      name: 'Test RSS edited ' + tag,
    });
    assert.equal(edited.fetchIntervalMinutes, 30);
    assert.ok(edited.updatedAt >= rss.updatedAt);
    assert.equal((await setSourceActive(conn, rss.id, false)).active, false);
    const keyless = await updateSource(conn, api.id, { apiKeyRef: null });
    assert.equal(keyless.apiKey.status, 'none');
    await assert.rejects(setSourceActive(conn, api.id, true), invalid('apiKeyRefMissing'));
    await updateSource(conn, api.id, { apiKeyRef: ref, active: true });
    await assert.rejects(
      updateSource(conn, api.id, { apiKeyRef: null }),
      invalid('apiKeyRefMissing'),
    );

    await recordSourceSuccess(conn, api.id, new Date('2026-12-13T09:00:00Z'));
    assert.equal((await getSource(conn, api.id))?.lastSuccessAt, '2026-12-13T09:00:00.000Z');

    const all = await listSources(conn);
    const mine = all.filter((s) => s.name.endsWith(tag));
    assert.equal(mine.length, 2);
    assert.deepEqual(
      (await listSources(conn, { activeOnly: true }))
        .filter((s) => s.name.endsWith(tag))
        .map((s) => s.id),
      [api.id],
    );
    const json = JSON.stringify(all);
    assert.ok(!json.includes(CANARY), 'no canary in list JSON');
    assert.ok(!/api_?key"\s*:\s*"/i.test(json), 'no raw apiKey value field');

    await deleteSource(conn, rss.id);
    assert.equal(await getSource(conn, rss.id), null);
    await assert.rejects(deleteSource(conn, rss.id), refused('not_found'));
    await assert.rejects(updateSource(conn, rss.id, { active: true }), refused('not_found'));
    // the name is free again after soft delete
    const again = await createSource(conn, {
      name: 'Test RSS edited ' + tag,
      kind: 'rss',
      baseUrl: 'https://c.example.org/',
      usageTerms: 't',
    });
    assert.notEqual(again.id, rss.id);
  } finally {
    // Roadmap 132: sources keep their revision history, so test rows are soft deleted too.
    await conn.db.execute(
      sql`update news_sources set active = false, deleted_at = now()
          where name like ${'%' + tag} and deleted_at is null`,
    );
    await conn.pool.end();
  }
});
