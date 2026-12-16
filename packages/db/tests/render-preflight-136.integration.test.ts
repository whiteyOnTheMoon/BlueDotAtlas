import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  migrateDatabase,
  openDatabase,
  preflightMedia,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('136: preflight media facts (rights, file availability, size)', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Preflight 136 ' + tag });
    assert.deepEqual(await preflightMedia(conn, project.id, []), []);
    const asset = (n: string, provider: string, width: number | null, height: number | null) =>
      createMediaAsset(conn, {
        provider,
        providerAssetId: tag + '-' + n,
        kind: 'image',
        title: 'Preflight ' + n,
        originUrl: 'https://example.invalid/' + n,
        creator: 'Synthetic',
        mimeType: 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: null,
        width,
        height,
      });
    const cached = await asset('cached', 't136_' + tag, 1920, 1080);
    const queued = await asset('queued', 't136_' + tag, 1280, 720);
    const failed = await asset('failed', 't136_' + tag, null, null);
    const upload = await asset('upload', 'own_upload', 3840, 2160);
    await decideProjectMedia(conn, project.id, {
      assetIds: [cached.id, queued.id],
      decision: 'approved',
      note: null,
    });
    await conn.pool.query(
      `INSERT INTO media_cache (asset_id, status, cache_key, format, sha256, size_bytes, ready_at)
       VALUES ($1::uuid, 'ready', $2, 'jpeg', $3, 1000, now())
       ON CONFLICT (asset_id) DO UPDATE SET status = 'ready', cache_key = $2, format = 'jpeg',
         sha256 = $3, size_bytes = 1000, ready_at = now()`,
      [cached.id, 'cache/media/' + 'a'.repeat(64) + '.jpg', 'a'.repeat(64)],
    );
    await conn.pool.query(
      `INSERT INTO media_cache (asset_id, status) VALUES ($1::uuid, 'requested')
       ON CONFLICT (asset_id) DO NOTHING`,
      [queued.id],
    );
    await conn.pool.query(
      `INSERT INTO media_cache (asset_id, status, reason) VALUES ($1::uuid, 'failed', 'provider_error')`,
      [failed.id],
    );
    const gone = randomUUID();
    const facts = await preflightMedia(conn, project.id, [
      cached.id,
      queued.id,
      failed.id,
      upload.id,
      cached.id,
      gone,
    ]);
    assert.deepEqual(
      facts.map((f) => [f.title, f.file, f.rights, f.width, f.height]),
      [
        ['Preflight cached', 'ready', 'pending', 1920, 1080],
        ['Preflight queued', 'pending', 'pending', 1280, 720],
        ['Preflight failed', 'missing', 'blocked', null, null],
        ['Preflight upload', 'missing', 'blocked', 3840, 2160],
        [gone, 'missing', 'blocked', null, null],
      ],
    );
  } finally {
    await conn.pool.end();
  }
});
