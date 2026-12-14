import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  cacheKeyInUse,
  claimCacheCheck,
  claimCacheFetch,
  createMediaAsset,
  createProject,
  decideProjectMedia,
  expireUnreferencedCache,
  getMediaAsset,
  getMediaCache,
  markCacheMissing,
  MediaAssetNotFound,
  migrateDatabase,
  openDatabase,
  readyCacheFileWithSha,
  recordCacheDownloaded,
  recordCacheFailure,
  recordCacheReady,
  requestMediaCache,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

test('105: cache queue with leases, reuse, re-fetch, retries and expiry', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  // Other runs' leftovers must not be claimed here.
  await conn.pool.query(`UPDATE media_cache SET next_attempt_at = now() + interval '1 day'
    WHERE status IN ('requested', 'downloaded')`);
  try {
    const asset = (n: string, provider = 'qa_cache') =>
      createMediaAsset(conn, {
        provider,
        providerAssetId: tag + '-' + n,
        kind: 'image',
        title: 'Cache ' + n,
        originUrl: 'https://example.invalid/' + n,
        creator: null,
        mimeType: 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: null,
        width: 640,
        height: 360,
      });
    const a = await asset('a');
    const b = await asset('b');
    const own = await asset('own', 'own_upload');

    // Own uploads are never cached; unknown assets fail the request.
    const req = await requestMediaCache(conn, [a.id, own.id]);
    assert.deepEqual(req.requested, [a.id]);
    assert.deepEqual(req.skippedOwnUploads, [own.id]);
    assert.equal(await getMediaCache(conn, own.id), null);
    await assert.rejects(requestMediaCache(conn, [randomUUID()]), MediaAssetNotFound);

    // One lease per entry.
    const first = await claimCacheFetch(conn, 'f1');
    assert.equal(first?.assetId, a.id);
    assert.equal(first.attempts, 1);
    assert.equal(first.provider, 'qa_cache');
    assert.equal(await claimCacheFetch(conn, 'f2'), null);
    const fileSha = sha('a' + tag);
    const fetchKey = `temp/fetch/${randomUUID()}.bin`;
    const file = {
      renditionId: 'orig',
      fetchKey,
      sha256: fileSha,
      sizeBytes: 1234,
      format: 'jpeg' as const,
    };
    assert.equal(
      await recordCacheDownloaded(conn, a.id, 'f2', file),
      false,
      'not the lease holder',
    );
    assert.equal(await recordCacheDownloaded(conn, a.id, 'f1', file), true);
    assert.equal(await cacheKeyInUse(conn, fetchKey), true);
    const check = await claimCacheCheck(conn, 'm1');
    assert.equal(check?.assetId, a.id);
    const cacheKey = `cache/media/${fileSha}.jpg`;
    assert.equal(
      await recordCacheReady(conn, a.id, 'm1', {
        cacheKey,
        sha256: fileSha,
        sizeBytes: 1234,
        format: 'jpeg',
        reused: false,
      }),
      true,
    );
    let entry = (await getMediaCache(conn, a.id))!;
    assert.equal(entry.status, 'ready');
    assert.equal(entry.attempts, 0);
    assert.equal(
      (await getMediaAsset(conn, a.id))!.fileSha256,
      fileSha,
      'first file version recorded',
    );
    assert.equal(await cacheKeyInUse(conn, cacheKey), true);
    assert.equal(
      await cacheKeyInUse(conn, fetchKey),
      false,
      'the fetch file is free after publishing',
    );
    assert.deepEqual(await readyCacheFileWithSha(conn, fileSha), {
      cacheKey,
      format: 'jpeg',
      sizeBytes: 1234,
    });

    // Requesting a ready entry again changes nothing (no second download).
    await requestMediaCache(conn, [a.id]);
    assert.equal((await getMediaCache(conn, a.id))!.status, 'ready');
    assert.equal(await claimCacheFetch(conn, 'f1'), null);

    // Missing file: controlled re-fetch at once.
    assert.equal(await markCacheMissing(conn, a.id, 'file_missing'), true);
    entry = (await getMediaCache(conn, a.id))!;
    assert.equal(entry.status, 'requested');
    assert.equal(entry.reason, 'file_missing');
    assert.equal(entry.sha256, fileSha, 'expected hash kept');
    const again = await claimCacheFetch(conn, 'f1');
    assert.equal(again?.assetSha256, fileSha);
    assert.equal(
      await recordCacheReady(conn, a.id, 'f1', {
        cacheKey,
        sha256: fileSha,
        sizeBytes: 1234,
        format: 'jpeg',
        reused: true,
      }),
      true,
    );
    assert.equal((await getMediaCache(conn, a.id))!.reuseCount, 1);

    // Transient failures back off, then give up; permanent ones fail at once.
    await requestMediaCache(conn, [b.id]);
    for (let i = 1; i <= 3; i++) {
      await conn.pool.query('UPDATE media_cache SET next_attempt_at = now() WHERE asset_id = $1', [
        b.id,
      ]);
      const c = await claimCacheFetch(conn, 'f1');
      assert.equal(c?.attempts, i);
      await recordCacheFailure(conn, b.id, 'f1', 'provider_error');
      entry = (await getMediaCache(conn, b.id))!;
      if (i < 3) {
        assert.equal(entry.status, 'requested');
        assert.ok(Date.parse(entry.nextAttemptAt) > Date.now() + 60_000, 'back-off');
      }
    }
    assert.equal(entry.status, 'failed');
    assert.equal(entry.reason, 'attempts_exhausted');
    await requestMediaCache(conn, [b.id]);
    assert.equal(
      (await getMediaCache(conn, b.id))!.status,
      'requested',
      'failed can be requested again',
    );
    await claimCacheFetch(conn, 'f1');
    await recordCacheFailure(conn, b.id, 'f1', 'hash_mismatch');
    assert.deepEqual(
      [(await getMediaCache(conn, b.id))!.status, (await getMediaCache(conn, b.id))!.reason],
      ['failed', 'hash_mismatch'],
    );

    // Expiry: unreferenced and unused → expired; approved for a project → kept.
    const c = await asset('c');
    const { project } = await createProject(conn, { title: 'Cache 105 ' + tag });
    await decideProjectMedia(conn, project.id, {
      assetIds: [c.id],
      decision: 'approved',
      note: null,
    });
    assert.equal(
      (await getMediaCache(conn, c.id))!.status,
      'requested',
      'approving requests the file',
    );
    assert.equal((await getMediaCache(conn, c.id))!.referenced, true);
    await claimCacheFetch(conn, 'f1');
    const cSha = sha('c' + tag);
    await recordCacheReady(conn, c.id, 'f1', {
      cacheKey: `cache/media/${cSha}.jpg`,
      sha256: cSha,
      sizeBytes: 10,
      format: 'jpeg',
      reused: false,
    });
    await conn.pool.query(
      `UPDATE media_cache SET ready_at = now() - interval '30 days', last_used_at = NULL WHERE asset_id = ANY($1::uuid[])`,
      [[a.id, c.id]],
    );
    const expired = await expireUnreferencedCache(conn);
    assert.ok(expired.includes(a.id));
    assert.ok(!expired.includes(c.id));
    assert.equal((await getMediaCache(conn, a.id))!.status, 'expired');
    assert.equal(await cacheKeyInUse(conn, cacheKey), false, 'an expired file may be removed');
    assert.equal((await getMediaCache(conn, c.id))!.status, 'ready');
    await requestMediaCache(conn, [a.id]);
    assert.equal(
      (await getMediaCache(conn, a.id))!.status,
      'requested',
      'expired can be requested again',
    );

    // Database guards.
    await assert.rejects(
      conn.pool.query(`UPDATE media_cache SET status = 'ready' WHERE asset_id = $1`, [b.id]),
      /media_cache_state/,
    );
    await assert.rejects(
      conn.pool.query(`UPDATE media_cache SET cache_key = '../../etc/passwd' WHERE asset_id = $1`, [
        b.id,
      ]),
      /media_cache_bounded/,
    );
  } finally {
    await conn.pool.end();
  }
});
