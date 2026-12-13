// Roadmap 099: NASA Image and Video Library adapter against fixtures in the official API format
// (images-api.nasa.gov). No network; the live check runs in CI (scripts/check-nasa-images-099.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseAssetLicenseInput, parseMediaAssetInput } from '@bluedotatlas/core/media-assets';
import {
  assetInputFrom,
  licenseProposalFrom,
  MediaRegistry,
  nasaAssetUrl,
  nasaImagesAdapter,
  nasaLicense,
  nasaRenditions,
  parseDuration,
  thirdPartySigns,
} from '../dist/media/index.js';

const fixture = (name) => readFileSync(new URL('./fixtures/nasa-images/' + name, import.meta.url), 'utf8');
const search = JSON.parse(fixture('search.json'));

function nasaFetch(overrides = {}) {
  const seen = [];
  const impl = async (raw) => {
    seen.push(raw);
    const url = new URL(raw);
    const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (overrides[url.pathname]) return overrides[url.pathname](url);
    if (url.hostname === 'images-api.nasa.gov' && url.pathname === '/search') {
      const id = url.searchParams.get('nasa_id');
      if (id) {
        const items = search.collection.items.filter((i) => i.data?.[0]?.nasa_id === id);
        return reply({ collection: { items, metadata: { total_hits: items.length } } });
      }
      return reply(search);
    }
    const asset = url.pathname.match(/^\/asset\/(SYN099-00[12])$/);
    if (asset) return reply(fixture('asset-' + asset[1].slice(-3) + '.json'));
    const meta = url.pathname.match(/^\/(image|video)\/SYN099-(00[12])\/metadata\.json$/);
    if (url.hostname === 'images-assets.nasa.gov' && meta) return reply(fixture('metadata-' + meta[2] + '.json'));
    return reply({ reason: 'not found' }, 404);
  };
  return { impl, seen };
}

const registry = (impl) => new MediaRegistry([nasaImagesAdapter], { env: {}, fetchImpl: impl });

test('099 adapter metadata: official hosts, no key, terms with check date', () => {
  assert.equal(nasaImagesAdapter.id, 'nasa_images');
  assert.deepEqual(nasaImagesAdapter.hosts, ['images-api.nasa.gov', 'images-assets.nasa.gov']);
  assert.equal(nasaImagesAdapter.keyVariable, null);
  assert.equal(nasaImagesAdapter.termsUrl, 'https://www.nasa.gov/nasa-brand-center/images-and-media/');
  assert.equal(nasaImagesAdapter.termsCheckedOn, '2026-12-13');
  assert.match(nasaImagesAdapter.termsSummary, /endorsement/);
});

test('099 search: official endpoint and parameters, normalised candidates with preview and origin', async () => {
  const { impl, seen } = nasaFetch();
  const page = await registry(impl).search('nasa_images', { text: 'hurricane', kinds: ['image', 'video'] });
  const url = new URL(seen[0]);
  assert.equal(url.origin + url.pathname, 'https://images-api.nasa.gov/search');
  assert.deepEqual(Object.fromEntries(url.searchParams), { q: 'hurricane', media_type: 'image,video', page: '1', page_size: '24' });
  assert.equal(page.total, 2);
  assert.equal(page.hasMore, true);
  // Invalid ids and unknown media types are dropped.
  assert.deepEqual(page.candidates.map((c) => [c.providerAssetId, c.kind]), [['SYN099-001', 'image'], ['SYN099-002', 'video']]);
  const [img, vid] = page.candidates;
  assert.equal(img.originUrl, 'https://images.nasa.gov/details/SYN099-001');
  assert.equal(img.preview.url, 'https://images-assets.nasa.gov/image/SYN099-001/SYN099-001~thumb.jpg', 'http upgraded to https');
  assert.equal(img.creator, 'NASA/Synthetic Photographer');
  assert.equal(img.publishedAt, '2026-09-30T00:00:00.000Z');
  assert.deepEqual(img.tags, ['hurricane', 'Earth']);
  assert.equal(vid.creator, 'NASA (JSC)');
  // Only images: the video is filtered by the registry even if NASA returned it.
  const onlyImages = await registry(impl).search('nasa_images', { text: 'hurricane', kinds: ['image'] });
  assert.deepEqual(onlyImages.candidates.map((c) => c.kind), ['image']);
});

test('099 details: resolutions from the asset manifest, metadata, NASA credit', async () => {
  const { impl, seen } = nasaFetch();
  const d = await registry(impl).details('nasa_images', 'SYN099-001');
  assert.deepEqual(d.renditions.map((r) => r.id), ['orig.tif', 'large.jpg', 'medium.jpg', 'thumb.jpg']);
  assert.ok(d.renditions.every((r) => r.url.startsWith('https://images-assets.nasa.gov/')), 'foreign hosts dropped');
  assert.deepEqual([d.width, d.height, d.durationMs], [5000, 4000, null]);
  assert.deepEqual(d.renditions[0], { id: 'orig.tif', url: 'https://images-assets.nasa.gov/image/SYN099-001/SYN099-001~orig.tif', mimeType: 'image/tiff', width: 5000, height: 4000, sizeBytes: 12345678, durationMs: null });
  assert.equal(d.license.licenseKind, 'government_work');
  assert.equal(d.license.licenseName, 'NASA Images and Media Usage Guidelines');
  assert.equal(d.license.attribution, 'NASA/Synthetic Photographer');
  assert.equal(d.license.thirdParty.flagged, false);
  assert.ok(d.license.notes.some((n) => /endorsement/.test(n)));
  assert.ok(seen.every((u) => ['images-api.nasa.gov', 'images-assets.nasa.gov'].includes(new URL(u).hostname)));
  // 097 records: a valid asset input and an UNREVIEWED proposal.
  const asset = parseMediaAssetInput(assetInputFrom(d, d.renditions[0]));
  assert.deepEqual([asset.kind, asset.width, asset.height, asset.mimeType, asset.originUrl], ['image', 5000, 4000, 'image/tiff', 'https://images.nasa.gov/details/SYN099-001']);
  const proposal = parseAssetLicenseInput(licenseProposalFrom('nasa_images', d.license));
  assert.equal(proposal.status, 'unreviewed');
});

test('099 third-party material is flagged and proposed as unknown (cannot be cleared)', async () => {
  const { impl } = nasaFetch();
  const d = await registry(impl).details('nasa_images', 'SYN099-002');
  assert.equal(d.kind, 'video');
  assert.equal(d.durationMs, 83_000);
  assert.deepEqual([d.width, d.height], [1920, 1080]);
  assert.equal(d.preview.videoUrl, 'https://images-assets.nasa.gov/video/SYN099-002/SYN099-002~preview.mp4');
  assert.deepEqual(d.renditions.map((r) => r.id), ['orig.mp4', 'large.mp4', 'preview.mp4', 'thumb.jpg']);
  assert.equal(d.license.licenseKind, 'unknown');
  assert.equal(d.license.licenseName, null);
  assert.equal(d.license.thirdParty.flagged, true);
  assert.ok(d.license.thirdParty.signals.includes('courtesy in description'));
  assert.ok(d.license.thirdParty.signals.some((s) => s.startsWith('XMP:Rights names')));
  assert.match(d.license.notes[0], /Third-party material suspected/);
  const proposal = parseAssetLicenseInput(licenseProposalFrom('nasa_images', d.license));
  assert.equal(proposal.status, 'unreviewed');
  assert.equal(proposal.licenseKind, 'unknown');
  // Clearing it as-is is impossible: the 097 rules require a known license basis.
  assert.throws(() => parseAssetLicenseInput({ ...licenseProposalFrom('nasa_images', d.license), status: 'cleared', usageContexts: ['film'], checkedAt: '2026-12-13T00:00:00Z' }), (e) => e.fields.includes('licenseKind'));
});

test('099 third-party signs: conservative on credits, quiet on NASA credits and mere mentions', () => {
  const sign = (data, meta) => thirdPartySigns(data, meta);
  assert.equal(sign({ description: 'Hurricane over the Atlantic.', photographer: 'NASA/Bill Example' }).flagged, false);
  assert.equal(sign({ description: 'Image courtesy of NASA/JPL-Caltech.' }).flagged, false);
  assert.equal(sign({ description: 'The ESA satellite Sentinel-2 observed the delta.' }).flagged, false);
  assert.equal(sign({}, { 'XMP:Credit': 'NASA Earth Observatory', 'EXIF:Copyright': 'Public Domain' }).flagged, false);
  for (const description of ['© 2026 Example Photo Agency', 'Credit: ESA/NASA', 'Photo: JAXA', 'Image courtesy of the Smithsonian Institution', 'Getty Images photo', 'Used with permission.']) {
    assert.equal(sign({ description }).flagged, true, description);
  }
  const outside = sign({ photographer: 'Jane Freelancer' });
  assert.deepEqual(outside.holders, ['Jane Freelancer']);
  assert.equal(nasaLicense('X1', { photographer: 'Jane Freelancer' }).licenseKind, 'unknown');
});

test('099 helpers: https-only asset links, renditions, durations', () => {
  assert.equal(nasaAssetUrl('http://images-assets.nasa.gov/image/A B/A B~orig.jpg'), 'https://images-assets.nasa.gov/image/A%20B/A%20B~orig.jpg');
  assert.equal(nasaAssetUrl('https://evil.example/x.jpg'), null);
  assert.equal(nasaAssetUrl(42), null);
  assert.deepEqual(nasaRenditions(['https://images-assets.nasa.gov/a/a~small.mp4', 'https://images-assets.nasa.gov/a/a~orig.mp4', 'https://images-assets.nasa.gov/a/a.srt', 'https://images-assets.nasa.gov/a/a~orig.exe']).map((r) => r.id), ['orig.mp4', 'small.mp4']);
  assert.equal(parseDuration('0:01:23'), 83_000);
  assert.equal(parseDuration('12.5 s'), 12_500);
  assert.equal(parseDuration('n/a'), null);
});

test('099 errors: unknown id, API outage and unexpected format are typed', async () => {
  const { impl } = nasaFetch({ '/asset/SYN099-404': () => new Response('{}', { status: 404 }) });
  await assert.rejects(registry(impl).details('nasa_images', 'SYN099-404'), (e) => e.code === 'not_found');
  await assert.rejects(registry(impl).details('nasa_images', '../etc/passwd'), (e) => e.code === 'not_found');
  const down = nasaFetch({ '/search': () => new Response('', { status: 503, headers: { 'retry-after': '60' } }) });
  await assert.rejects(registry(down.impl).search('nasa_images', { text: 'storm' }), (e) => e.code === 'rate_limited' && e.retryAfterSeconds === 60);
  const odd = nasaFetch({ '/search': () => new Response(JSON.stringify({ items: [] })) });
  await assert.rejects(registry(odd.impl).search('nasa_images', { text: 'storm' }), (e) => e.code === 'unexpected_response');
  // The gallery keeps working when NASA is down: the outage is a status, not an exception.
  const combined = await registry(down.impl).searchAll({ text: 'storm' });
  assert.deepEqual(combined.providers.map((p) => [p.provider, p.status, p.error?.code]), [['nasa_images', 'error', 'rate_limited']]);
});
