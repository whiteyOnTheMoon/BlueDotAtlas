// Roadmap 060 acceptance: identical input repeatedly yields the same structured production.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalJson,
  verifyRenderManifest,
  writeRenderManifest,
  timelinePreviewSvg,
} from './v1.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, repo), 'utf8'));
const { manifestFor } = await import('../../../scripts/render-manifest-060.mjs');
const doc = read('docs/film/hurricanes-9min-v2g.scene.json');
const timing = read('docs/film/hurricanes-9min-v2g.narration-timing.json');

/** Same document with every object's keys in reverse order. */
const shuffled = (v) =>
  Array.isArray(v)
    ? v.map(shuffled)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .reverse()
            .map((k) => [k, shuffled(v[k])]),
        )
      : v;

test('identical input → byte-identical manifest and preview, independent of key order', async () => {
  const a = await manifestFor(doc, timing, { grade: true, music: true });
  const b = await manifestFor(structuredClone(doc), structuredClone(timing), {
    grade: true,
    music: true,
  });
  const c = await manifestFor(shuffled(doc), shuffled(timing), { grade: true, music: true });
  assert.equal(a.text, b.text);
  assert.equal(a.text, c.text);
  assert.equal(timelinePreviewSvg(a.manifest), timelinePreviewSvg(c.manifest));
  assert.ok(verifyRenderManifest(JSON.parse(a.text)));
  assert.ok(!a.text.match(/20\d\d-\d\d-\d\dT\d\d:/), 'no timestamps of the run itself');
});

test('the manifest fixes order, media in/out, sources, audio, data and version', async () => {
  const { manifest } = await manifestFor(doc, timing, { grade: true, music: true });
  assert.equal(manifest.schema, 'bluedotatlas.render-manifest');
  assert.equal(manifest.version, 1);
  assert.equal(manifest.renderer.name, 'scene-v1');
  assert.match(manifest.renderer.version, /^scene-v1\./);
  assert.equal(manifest.order.length, 59);
  assert.equal(
    manifest.order.reduce((n, o) => n + o.frames, 0),
    doc.durationFrames,
  );
  manifest.order.forEach((o, i) =>
    assert.equal(
      o.startFrame,
      i ? manifest.order[i - 1].startFrame + manifest.order[i - 1].frames : 0,
    ),
  );
  const withMedia = manifest.order.filter((o) => o.media);
  for (const o of withMedia)
    assert.ok(o.media.outFrame >= o.media.inFrame + o.frames, `${o.shotId}: out covers the shot`);
  assert.deepEqual(
    manifest.media.map((m) => m.assetId),
    [...new Set(withMedia.map((o) => o.media.assetId))].sort(),
  );
  for (const m of manifest.media.filter((x) => !x.assetId.startsWith('brand-')))
    assert.ok(m.sourceIds.length && m.credit, `${m.assetId} has source and credit`);
  assert.equal(manifest.audio.narration.sha256, timing.wavSha256);
  assert.equal(manifest.audio.music.sha256, timing.music.sha256);
  assert.ok(manifest.data.some((d) => d.id === 'polo-plus-90kt'));
  const sourceIds = new Set(manifest.sources.map((s) => s.id));
  for (const m of manifest.media)
    for (const id of m.sourceIds) assert.ok(sourceIds.has(id), `source ${id} listed`);
  assert.equal(manifest.scene.publicationAuthorized, false);
});

test('any change to the production changes the manifest hash', async () => {
  const base = (await manifestFor(doc, timing, { grade: true, music: true })).manifest
    .manifestSha256;
  const moved = structuredClone(doc);
  const shot = moved.scenes[1].shots.find((s) => s.assetIds.length);
  shot.assetInFrame += 30;
  const variants = [
    await manifestFor(moved, timing, { grade: true, music: true }),
    await manifestFor(doc, { ...timing, wavSha256: '0'.repeat(64) }, { grade: true, music: true }),
    await manifestFor(doc, timing, { grade: false, music: true }),
    await manifestFor(doc, timing, { grade: true, music: false }),
  ];
  const hashes = variants.map((v) => v.manifest.manifestSha256);
  assert.equal(new Set([base, ...hashes]).size, 5);
  const tampered = JSON.parse(variants[0].text);
  tampered.order[3].frames += 1;
  assert.equal(verifyRenderManifest(tampered), false);
});

test('a written manifest is immutable; writing the same one again is idempotent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bda-manifest-060-'));
  try {
    const path = join(dir, 'render-manifest.v1.json');
    const { text } = await manifestFor(doc, timing, {});
    assert.equal(writeRenderManifest(path, text), 'written');
    assert.equal(writeRenderManifest(path, text), 'unchanged');
    const other = (await manifestFor(doc, timing, { grade: true })).text;
    assert.throws(() => writeRenderManifest(path, other), /immutable/);
    assert.equal(readFileSync(path, 'utf8'), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the preview shows every shot and its media', async () => {
  const { manifest } = await manifestFor(doc, timing, {});
  const svg = timelinePreviewSvg(manifest);
  for (const o of manifest.order) assert.ok(svg.includes(`<title>${o.shotId} ${o.kind}`), o.shotId);
  assert.match(svg, /F063-K12-SVS5600-SST23Y \d+\.\d–\d+\.\d s/);
  assert.equal(
    canonicalJson({ b: 1, a: [2, { d: 1, c: 0 }] }),
    '{\n  "a": [\n    2,\n    {\n      "c": 0,\n      "d": 1\n    }\n  ],\n  "b": 1\n}\n',
  );
});
