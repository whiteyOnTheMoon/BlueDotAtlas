// Roadmap 104: gallery filters and project media decisions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DECISION_BATCH_LIMIT,
  durationLabel,
  galleryText,
  meetsResolution,
  parseGalleryQuery,
  parseMediaDecisionInput,
  resolutionLabel,
} from '../dist/media-gallery.js';

const q = (s) => parseGalleryQuery(new URLSearchParams(s));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('gallery query: defaults, filters and refusals', () => {
  assert.deepEqual(q(''), {
    ok: true,
    value: { q: null, kind: null, provider: null, resolution: 'any', rights: 'any', decision: 'any' },
  });
  const full = q('q=%20Storm%0A%20surge%20&kind=video&provider=own_upload&resolution=full_hd&rights=cleared&decision=open');
  assert.deepEqual(full.value, {
    q: 'Storm surge',
    kind: 'video',
    provider: 'own_upload',
    resolution: 'full_hd',
    rights: 'cleared',
    decision: 'open',
  });
  for (const [s, field] of [
    ['page=2', 'query'],
    ['kind=video&kind=image', 'kind'],
    ['kind=hologram', 'kind'],
    ['provider=NASA', 'provider'],
    ['resolution=8k', 'resolution'],
    ['rights=maybe', 'rights'],
    ['decision=later', 'decision'],
    ['q=' + 'x'.repeat(101), 'q'],
  ]) {
    const r = q(s);
    assert.equal(r.ok, false, s);
    assert.equal(r.field, field, s);
  }
  assert.equal(galleryText('‮evil\u0000 text '), 'evil text');
  assert.equal(galleryText(' \t '), null);
});

test('decision input: approve, reject, remove, bounds', () => {
  assert.deepEqual(parseMediaDecisionInput({ assetIds: [id(1), id(2)], decision: 'approved' }), {
    ok: true,
    value: { assetIds: [id(1), id(2)], decision: 'approved', note: null },
  });
  assert.equal(
    parseMediaDecisionInput({ assetIds: [id(1)], decision: 'rejected', note: ' blurry \n' }).value.note,
    'blurry',
  );
  const bad = [
    [null, 'body'],
    [[], 'body'],
    [{ assetIds: [id(1)], decision: 'approved', extra: 1 }, 'body'],
    [{ assetIds: [], decision: 'approved' }, 'assetIds'],
    [{ assetIds: Array.from({ length: DECISION_BATCH_LIMIT + 1 }, (_, i) => id(i + 1)), decision: 'approved' }, 'assetIds'],
    [{ assetIds: ['not-a-uuid'], decision: 'approved' }, 'assetIds'],
    [{ assetIds: ['ABCDEF00-0000-4000-8000-000000000001'], decision: 'approved' }, 'assetIds'],
    [{ assetIds: [id(1), id(1)], decision: 'approved' }, 'assetIds'],
    [{ assetIds: [id(1)], decision: 'cleared' }, 'decision'],
    [{ assetIds: [id(1)], decision: 'approved', note: 5 }, 'note'],
    [{ assetIds: [id(1)], decision: 'approved', note: 'x'.repeat(501) }, 'note'],
    [{ assetIds: [id(1)], decision: 'remove', note: 'why' }, 'note'],
  ];
  for (const [input, field] of bad) {
    const r = parseMediaDecisionInput(input);
    assert.equal(r.ok, false, JSON.stringify(input));
    assert.equal(r.field, field, JSON.stringify(input));
  }
});

test('resolution and duration labels', () => {
  assert.equal(resolutionLabel(3840, 2160), '4K');
  assert.equal(resolutionLabel(1080, 1920), '1080p');
  assert.equal(resolutionLabel(1280, 720), '720p');
  assert.equal(resolutionLabel(640, 360), 'SD');
  assert.equal(resolutionLabel(null, null), null);
  assert.equal(meetsResolution(1920, 1080, 'full_hd'), true);
  assert.equal(meetsResolution(1280, 720, 'full_hd'), false);
  assert.equal(meetsResolution(null, null, 'hd'), false);
  assert.equal(meetsResolution(null, null, 'any'), true);
  assert.equal(durationLabel(83_000), '1:23');
  assert.equal(durationLabel(400), '0:01');
  assert.equal(durationLabel(null), null);
});
