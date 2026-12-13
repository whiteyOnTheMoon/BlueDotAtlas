import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  documentationGaps,
  MediaValidationError,
  parseAssetLicenseInput,
  parseMediaAssetInput,
  parseMediaAssetPatch,
  rightsGate,
  rightsOverview,
  SCENE_KIND,
  usageContexts,
} from '../dist/media-assets.js';

const sha = 'a'.repeat(64);
const asset = (over = {}) => ({
  provider: 'nasa_images',
  providerAssetId: 'PIA00001',
  kind: 'image',
  title: 'Synthetic image',
  originUrl: 'https://images.example.org/PIA00001',
  ...over,
});
const license = (over = {}) => ({
  status: 'cleared',
  licenseKind: 'cc_by',
  licenseName: 'CC BY',
  licenseVersion: '4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  attributionRequired: true,
  attribution: 'Jane Doe / CC BY 4.0',
  usageContexts: ['film'],
  checkedAt: '2026-12-01T00:00:00Z',
  reason: 'checked',
  ...over,
});
const fields = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof MediaValidationError);
    return e.fields;
  }
  assert.fail('expected a validation error');
};

test('097 asset input: provider, origin, type, length and resolution are validated', () => {
  const a = parseMediaAssetInput(asset({ width: 4000, height: 3000, mimeType: 'image/jpeg' }));
  assert.equal(a.fileSha256, null);
  assert.equal(SCENE_KIND[a.kind], 'still');
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ provider: 'NASA' }))),
    ['provider'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ originUrl: 'ftp://x' }))),
    ['originUrl'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ durationMs: 1000 }))),
    ['durationMs'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ mimeType: 'video/mp4' }))),
    ['mimeType'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ width: 10 }))),
    ['height'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ kind: 'audio', width: 10, height: 10 }))),
    ['width'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetInput(asset({ extra: 1 }))),
    ['body'],
  );
  assert.deepEqual(
    fields(() => parseMediaAssetPatch({})),
    ['patch'],
  );
  // Identity fields are not patchable: the unknown key is named (the patch is also empty).
  assert.ok(fields(() => parseMediaAssetPatch({ provider: 'x' })).includes('body'));
});

test('097 license input: a clearance needs the full 014 record, other statuses a reason', () => {
  assert.deepEqual(documentationGaps(parseAssetLicenseInput(license())), []);
  assert.deepEqual(
    fields(() =>
      parseAssetLicenseInput({
        status: 'cleared',
        licenseKind: 'unknown',
        attributionRequired: true,
        reason: 'x',
      }),
    ),
    ['attribution', 'checkedAt', 'licenseKind', 'licenseName', 'licenseUrl', 'usageContexts'],
  );
  const blocked = parseAssetLicenseInput({
    status: 'blocked',
    licenseKind: 'unknown',
    reason: 'Third-party material',
  });
  assert.deepEqual(blocked.usageContexts, []);
  assert.deepEqual(
    fields(() => parseAssetLicenseInput({ status: 'blocked', licenseKind: 'unknown' })),
    ['reason'],
  );
  assert.deepEqual(
    fields(() => parseAssetLicenseInput(license({ expiresAt: '2026-11-01T00:00:00Z' }))),
    ['expiresAt'],
  );
  assert.deepEqual(
    fields(() => parseAssetLicenseInput(license({ usageContexts: ['film', 'film'] }))),
    ['usageContexts'],
  );
  // License text instead of a link is enough evidence.
  assert.deepEqual(
    documentationGaps(
      parseAssetLicenseInput(
        license({ licenseUrl: null, licenseText: 'Permission letter, 2026-12-01' }),
      ),
    ),
    [],
  );
});

test('097 rights gate is fail-closed and names every reason', () => {
  const l = { ...parseAssetLicenseInput(license()), fileSha256: sha };
  const now = new Date('2026-12-13T00:00:00Z');
  assert.deepEqual(rightsGate({ fileSha256: null }, null, 'film', now).reasons, ['no_license']);
  assert.equal(rightsGate({ fileSha256: null }, null, 'film', now).status, 'unreviewed');
  const ok = rightsGate({ fileSha256: sha }, l, 'film', now);
  assert.equal(ok.usable, true);
  assert.equal(ok.credit, 'Jane Doe / CC BY 4.0');
  assert.deepEqual(rightsGate({ fileSha256: sha }, l, 'thumbnail', now).reasons, [
    'context_not_covered',
  ]);
  assert.deepEqual(rightsGate({ fileSha256: 'b'.repeat(64) }, l, 'film', now).reasons, [
    'other_file_version',
  ]);
  assert.deepEqual(rightsGate({ fileSha256: null }, l, 'film', now).reasons, ['no_file_hash']);
  assert.deepEqual(
    rightsGate({ fileSha256: sha }, { ...l, expiresAt: '2026-12-12T00:00:00Z' }, 'film', now)
      .reasons,
    ['expired'],
  );
  // A stored record that lost documentation (e.g. imported) still blocks.
  assert.deepEqual(
    rightsGate({ fileSha256: sha }, { ...l, licenseKind: 'unknown', checkedAt: null }, 'film', now)
      .reasons,
    ['license_unknown', 'checked_at_missing'],
  );
  for (const status of ['unreviewed', 'blocked', 'rejected']) {
    const gate = rightsGate({ fileSha256: sha }, { ...l, status }, 'film', now);
    assert.equal(gate.usable, false);
    assert.equal(gate.status, status);
    assert.deepEqual(gate.reasons, [status]);
  }
  const overview = rightsOverview({ fileSha256: sha }, l, now);
  assert.deepEqual(Object.keys(overview), [...usageContexts]);
  assert.deepEqual(
    usageContexts.filter((c) => overview[c].usable),
    ['film'],
  );
});
