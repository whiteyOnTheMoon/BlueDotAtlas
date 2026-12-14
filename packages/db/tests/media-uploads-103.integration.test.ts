import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { probeVerdict } from '@bluedotatlas/core/media-upload';
import {
  acceptMediaUpload,
  assetWithSha,
  claimQuarantinedUpload,
  getMediaAsset,
  getMediaUpload,
  listMediaUploads,
  mediaUploadUsage,
  migrateDatabase,
  openDatabase,
  quarantineKeyInUse,
  recordQuarantinedUpload,
  rejectMediaUpload,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

test('103: uploads are quarantined, leased once, and their final decision is immutable', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID();
  try {
    const before = await mediaUploadUsage(conn);
    const a = await recordQuarantinedUpload(conn, {
      id: randomUUID(),
      displayName: 'Polo eye.jpg',
      declaredMime: 'image/jpeg',
      format: 'jpeg',
      sizeBytes: 1000,
      sha256: sha('a' + tag),
    });
    const b = await recordQuarantinedUpload(conn, {
      id: randomUUID(),
      displayName: 'broken.mp4',
      declaredMime: 'video/mp4',
      format: 'mp4',
      sizeBytes: 2000,
      sha256: sha('b' + tag),
    });
    assert.equal(a.status, 'quarantined');
    assert.equal(await mediaUploadUsage(conn), before + 3000);
    assert.equal(await quarantineKeyInUse(conn, `temp/quarantine/${a.id}.bin`), true);

    // Lease: two workers never get the same upload.
    const first = await claimQuarantinedUpload(conn, 'w1');
    const second = await claimQuarantinedUpload(conn, 'w2');
    assert.ok(first && second);
    assert.notEqual(first.id, second.id);
    assert.equal(first.attempts, 1);
    const mineA = first.id === a.id ? 'w1' : 'w2';
    const mineB = mineA === 'w1' ? 'w2' : 'w1';

    // Reject: only the lease holder, with reasons; the row is final afterwards.
    assert.equal(
      await rejectMediaUpload(conn, b.id, mineA, ['decode_errors'], null),
      null,
      'foreign lease',
    );
    const rejected = await rejectMediaUpload(
      conn,
      b.id,
      mineB,
      ['decode_errors', 'decode_errors'],
      null,
    );
    assert.deepEqual([rejected?.status, rejected?.problems], ['rejected', ['decode_errors']]);
    assert.equal(await quarantineKeyInUse(conn, `temp/quarantine/${b.id}.bin`), false);
    assert.equal(await mediaUploadUsage(conn), before + 1000, 'rejected uploads do not count');
    await assert.rejects(
      conn.pool.query(
        `UPDATE media_uploads SET status = 'quarantined', processed_at = NULL, problems = '[]' WHERE id = $1`,
        [b.id],
      ),
      /final/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM media_uploads WHERE id = $1', [b.id]),
      /audit record/,
    );

    // Accept: asset with own_upload provider, checked technical facts, rights unreviewed.
    const verdict = probeVerdict('jpeg', {
      format: { format_name: 'jpeg_pipe' },
      streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 4000, height: 3000 }],
    });
    const accepted = await acceptMediaUpload(
      conn,
      a,
      mineA,
      { libraryKey: `uploads/library/${a.sha256}.jpg`, sha256: a.sha256, sizeBytes: 1000 },
      verdict,
    );
    assert.equal(accepted?.status, 'accepted');
    const asset = await getMediaAsset(conn, accepted!.assetId!);
    assert.equal(asset?.provider, 'own_upload');
    assert.equal(asset?.providerAssetId, a.id);
    assert.equal(asset?.title, 'Polo eye');
    assert.equal(asset?.fileSha256, a.sha256);
    assert.deepEqual([asset?.width, asset?.height, asset?.mimeType], [4000, 3000, 'image/jpeg']);
    assert.equal(asset?.license?.status, 'unreviewed');
    assert.ok(Object.values(asset!.rights).every((g) => !g.usable));
    assert.equal(await assetWithSha(conn, a.sha256), asset!.id);
    // A file swap is impossible after the decision.
    await assert.rejects(
      conn.pool.query(`UPDATE media_uploads SET library_key = $2 WHERE id = $1`, [
        a.id,
        `uploads/library/${'0'.repeat(64)}.jpg`,
      ]),
      /final/,
    );

    // Bounds: invalid keys, formats and inconsistent outcomes are refused by the database.
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO media_uploads (display_name, declared_mime, format, size_bytes, sha256, quarantine_key)
         VALUES ('x', 'image/svg+xml', 'svg', 1, $1, 'temp/quarantine/../../x.bin')`,
        [sha('c' + tag)],
      ),
      /media_uploads_bounded/,
    );
    const c = await recordQuarantinedUpload(conn, {
      id: randomUUID(),
      displayName: 'c.png',
      declaredMime: 'image/png',
      format: 'png',
      sizeBytes: 10,
      sha256: sha('c' + tag),
    });
    await assert.rejects(
      conn.pool.query(
        `UPDATE media_uploads SET status = 'accepted', processed_at = now() WHERE id = $1`,
        [c.id],
      ),
      /media_uploads_outcome/,
      'accepted without asset and library file',
    );
    await assert.rejects(
      conn.pool.query(
        `UPDATE media_uploads SET status = 'rejected', processed_at = now() WHERE id = $1`,
        [c.id],
      ),
      /media_uploads_outcome/,
      'rejected without reasons',
    );
    await assert.rejects(
      conn.pool.query(`UPDATE media_uploads SET sha256 = $2 WHERE id = $1`, [c.id, sha('d' + tag)]),
      /immutable/,
    );
    assert.ok((await listMediaUploads(conn)).some((u) => u.id === c.id));
    assert.equal((await getMediaUpload(conn, c.id))?.status, 'quarantined');
  } finally {
    await conn.pool.end();
  }
});
