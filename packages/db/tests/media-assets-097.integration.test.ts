import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MediaValidationError,
  parseAssetLicenseInput,
  parseMediaAssetInput,
} from '@bluedotatlas/core/media-assets';
import {
  assetRightsGate,
  createMediaAsset,
  findLibraryAssets,
  getAssetLicenses,
  listMediaAssets,
  MediaAssetDuplicate,
  MediaAssetNoFileHash,
  migrateDatabase,
  openDatabase,
  recordAssetLicense,
  updateMediaAsset,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const sha = (c: string) => c.repeat(64);
const cleared = {
  status: 'cleared',
  licenseKind: 'cc_by',
  licenseName: 'Creative Commons Attribution',
  licenseVersion: '4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  attributionRequired: true,
  attribution: 'Synthetic Photographer / CC BY 4.0',
  usageContexts: ['internal_preview', 'film'],
  checkedAt: '2026-12-13T10:00:00Z',
  reason: 'Synthetic 097: license page checked, credit recorded.',
};

test('097: assets without documented rights are blocked; clearances are documented, versioned and append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    // 1. A new asset has no license: blocked in every context.
    const asset = await createMediaAsset(
      conn,
      parseMediaAssetInput({
        provider: 'synthetic_097',
        providerAssetId: 'clip-' + tag,
        kind: 'video',
        title: 'Synthetic 097 storm clip',
        originUrl: 'https://media.example.org/097/' + tag,
        creator: 'Synthetic Photographer',
        mimeType: 'video/mp4',
        sizeBytes: 12_345_678,
        durationMs: 8000,
        width: 1920,
        height: 1080,
      }),
    );
    assert.equal(asset.license, null);
    for (const gate of Object.values(asset.rights)) {
      assert.equal(gate.usable, false);
      assert.equal(gate.status, 'unreviewed');
      assert.deepEqual(gate.reasons, ['no_license']);
    }
    await assert.rejects(
      createMediaAsset(
        conn,
        parseMediaAssetInput({
          provider: 'synthetic_097',
          providerAssetId: 'clip-' + tag,
          kind: 'video',
          title: 'Duplicate',
          originUrl: 'https://media.example.org/097/dup',
        }),
      ),
      (e) => e instanceof MediaAssetDuplicate && e.existingId === asset.id,
    );

    // 099: the search marks items that are already in the library.
    const library = await findLibraryAssets(conn, [
      { provider: 'synthetic_097', providerAssetId: 'clip-' + tag },
      { provider: 'synthetic_097', providerAssetId: 'missing-' + tag },
    ]);
    assert.equal(library.size, 1);
    assert.deepEqual(library.get('synthetic_097\u0000clip-' + tag), {
      id: asset.id,
      rightsStatus: 'unreviewed',
    });
    assert.equal((await findLibraryAssets(conn, [])).size, 0);

    // 2. Without a file hash nothing can be cleared; unreviewed can be recorded.
    await assert.rejects(
      recordAssetLicense(conn, asset.id, parseAssetLicenseInput(cleared)),
      MediaAssetNoFileHash,
    );
    const pending = await recordAssetLicense(
      conn,
      asset.id,
      parseAssetLicenseInput({
        status: 'unreviewed',
        licenseKind: 'unknown',
        reason: 'Found via search; terms not checked.',
      }),
    );
    assert.equal(pending.license?.revision, 1);
    assert.equal(pending.rights.film.usable, false);
    assert.deepEqual(pending.rights.film.reasons, ['unreviewed']);

    // 3. An undocumented clearance is refused in core and by the database itself.
    assert.throws(
      () => parseAssetLicenseInput({ ...cleared, licenseKind: 'unknown', attribution: null }),
      (e) =>
        e instanceof MediaValidationError &&
        e.fields.includes('licenseKind') &&
        e.fields.includes('attribution'),
    );
    await updateMediaAsset(conn, asset.id, { fileSha256: sha('a') });
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO asset_licenses (asset_id, revision, status, license_kind, reviewer, reason, file_sha256)
         VALUES ($1::uuid, 99, 'cleared', 'cc_by', 'admin', 'raw insert', $2)`,
        [asset.id, sha('a')],
      ),
      /asset_licenses_cleared_documented/,
    );

    // 4. A documented clearance opens exactly the covered contexts for this file version.
    const ok = await recordAssetLicense(conn, asset.id, parseAssetLicenseInput(cleared));
    assert.equal(ok.license?.revision, 2);
    assert.equal(ok.license?.fileSha256, sha('a'));
    assert.equal(ok.license?.reviewer, 'admin');
    assert.equal(ok.rights.film.usable, true);
    assert.equal(ok.rights.film.credit, 'Synthetic Photographer / CC BY 4.0');
    assert.equal(ok.rights.internal_preview.usable, true);
    assert.deepEqual(ok.rights.thumbnail.reasons, ['context_not_covered']);
    assert.equal(ok.rights.monetized.usable, false);
    assert.equal((await assetRightsGate(conn, asset.id, 'film')).usable, true);
    const usable = await listMediaAssets(conn, { provider: 'synthetic_097', usableFor: 'film' });
    assert.ok(usable.assets.some((a) => a.id === asset.id));

    // 5. A new file version voids the clearance until it is reviewed again.
    const replaced = await updateMediaAsset(conn, asset.id, { fileSha256: sha('b') });
    assert.equal(replaced.rights.film.usable, false);
    assert.deepEqual(replaced.rights.film.reasons, ['other_file_version']);
    assert.equal(replaced.rights.film.status, 'blocked');
    await assert.rejects(
      updateMediaAsset(conn, asset.id, { width: 100, height: null }),
      (e) => e instanceof MediaValidationError,
    );

    // 6. Licenses and assets are never changed or deleted.
    await assert.rejects(
      conn.pool.query(`UPDATE asset_licenses SET status = 'cleared' WHERE asset_id = $1::uuid`, [
        asset.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM asset_licenses WHERE asset_id = $1::uuid', [asset.id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM media_assets WHERE id = $1::uuid', [asset.id]),
      /never deleted/,
    );
    const history = await getAssetLicenses(conn, asset.id);
    assert.deepEqual(
      history.licenses.map((l) => [l.revision, l.status]),
      [
        [2, 'cleared'],
        [1, 'unreviewed'],
      ],
    );

    // 7. Expired licenses block; a blocked revision overrides an earlier clearance.
    await recordAssetLicense(
      conn,
      asset.id,
      parseAssetLicenseInput({
        ...cleared,
        checkedAt: '2020-01-01T00:00:00Z',
        expiresAt: '2021-01-01T00:00:00Z',
      }),
    );
    assert.deepEqual((await assetRightsGate(conn, asset.id, 'film')).reasons, ['expired']);
    const blocked = await recordAssetLicense(
      conn,
      asset.id,
      parseAssetLicenseInput({
        status: 'blocked',
        licenseKind: 'cc_by',
        reason: 'Third-party material in the clip.',
      }),
    );
    assert.equal(blocked.licenseRevisions, 4);
    assert.equal(blocked.rights.film.status, 'blocked');
    assert.deepEqual(blocked.rights.film.reasons, ['blocked']);
  } finally {
    await conn.pool.end();
  }
});
