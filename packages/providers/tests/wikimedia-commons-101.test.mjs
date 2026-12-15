// Roadmap 101: Wikimedia Commons adapter against fixtures in the MediaWiki Action API format
// (formatversion=2, prop=imageinfo with extmetadata). No network; the live check runs in CI
// (scripts/check-commons-101.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseAssetLicenseInput, parseMediaAssetInput, rightsGate } from '@bluedotatlas/core/media-assets';
import {
  assetInputFrom,
  commonsCredit,
  commonsDate,
  commonsLicenseKind,
  commonsSearchText,
  commonsUrl,
  licenseProposalFrom,
  MediaRegistry,
  plainText,
  wikimediaCommonsAdapter,
} from '../dist/media/index.js';

const search = JSON.parse(readFileSync(new URL('./fixtures/wikimedia-commons/search.json', import.meta.url), 'utf8'));

function commonsFetch(override) {
  const seen = [];
  const impl = async (raw) => {
    seen.push(raw);
    const url = new URL(raw);
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (override) return override(url, reply);
    if (url.hostname !== 'commons.wikimedia.org' || url.pathname !== '/w/api.php') return reply({}, 404);
    const ids = url.searchParams.get('pageids');
    if (ids) {
      const pages = search.query.pages.filter((p) => String(p.pageid) === ids);
      return reply({ batchcomplete: true, query: { pages: pages.length ? pages : [{ pageid: Number(ids), missing: true }] } });
    }
    return reply(search);
  };
  return { impl, seen };
}

const registry = (impl) => new MediaRegistry([wikimediaCommonsAdapter], { env: {}, fetchImpl: impl });

test('101 adapter metadata: official hosts, no key, reuse terms with check date', () => {
  assert.equal(wikimediaCommonsAdapter.id, 'wikimedia_commons');
  assert.deepEqual(wikimediaCommonsAdapter.hosts, ['commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org']);
  assert.equal(wikimediaCommonsAdapter.keyVariable, null);
  assert.equal(wikimediaCommonsAdapter.optional, false);
  assert.equal(wikimediaCommonsAdapter.termsUrl, 'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en');
  assert.match(wikimediaCommonsAdapter.termsCheckedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(wikimediaCommonsAdapter.termsSummary, /per file/);
  assert.match(wikimediaCommonsAdapter.termsSummary, /NC\/ND/);
});

test('101 search: official API parameters, ranked and filtered candidates', async () => {
  const { impl, seen } = commonsFetch();
  const page = await registry(impl).search('wikimedia_commons', { text: 'hurricane', page: 2, perPage: 24 });
  const url = new URL(seen[0]);
  assert.equal(url.origin + url.pathname, 'https://commons.wikimedia.org/w/api.php');
  const p = Object.fromEntries(url.searchParams);
  assert.equal(p.action, 'query');
  assert.equal(p.format, 'json');
  assert.equal(p.formatversion, '2');
  assert.equal(p.maxlag, '5');
  assert.equal(p.generator, 'search');
  assert.equal(p.gsrsearch, 'hurricane', 'all kinds: no file type keyword');
  assert.equal(p.gsrnamespace, '6');
  assert.equal(p.gsrlimit, '24');
  assert.equal(p.gsroffset, '24');
  assert.equal(p.prop, 'imageinfo');
  assert.equal(p.iiprop, 'url|size|mime|mediatype|extmetadata');
  assert.equal(p.iiurlwidth, '500');
  assert.match(p.iiextmetadatafilter, /LicenseShortName/);
  assert.equal(page.hasMore, true);
  assert.equal(page.total, null);
  // Rank order by `index`; OFFICE (pdf), non-file pages and nothing else dropped.
  assert.deepEqual(
    page.candidates.map((c) => [c.providerAssetId, c.kind]),
    [['1010001', 'image'], ['1010002', 'video'], ['1010003', 'image'], ['1010004', 'graphic'], ['1010005', 'image'], ['1010006', 'image'], ['1010008', 'image']],
  );
  const [img, vid] = page.candidates;
  assert.equal(img.title, 'SYN101 hurricane eye from orbit', 'file title without namespace and extension');
  assert.equal(img.creator, 'Synthetic Photographer', 'HTML removed');
  assert.equal(img.originUrl, 'https://commons.wikimedia.org/wiki/File:SYN101_hurricane_eye_from_orbit.jpg');
  assert.match(img.preview.url, /^https:\/\/thumb\.wikimedia\.org\/.*640px-[^?]*$/, 'thumb host, no tracking parameters');
  assert.equal(img.publishedAt, '2026-09-29T00:00:00.000Z');
  assert.deepEqual(img.tags, ['Hurricanes', 'Synthetic test files']);
  assert.equal(img.width, 4000);
  assert.equal(vid.title, 'SYN101 storm surge timelapse');
  assert.equal(vid.description, 'Synthetic time-lapse of a storm surge & waves.');
  assert.equal(vid.durationMs, 42_500);
  const foreign = page.candidates.find((c) => c.providerAssetId === '1010008');
  assert.equal(foreign.preview, null, 'thumbnail on a foreign host is dropped');
});

test('101 search: one kind adds the CirrusSearch file type; search operators are stripped', async () => {
  assert.equal(commonsSearchText({ text: 'storm', kinds: ['video'] }), 'storm filetype:video');
  assert.equal(commonsSearchText({ text: 'storm', kinds: ['graphic'] }), 'storm filetype:drawing');
  assert.equal(commonsSearchText({ text: 'storm insource:x intitle:y filetype:pdf', kinds: ['image', 'video'] }), 'storm');
  const { impl, seen } = commonsFetch();
  const page = await registry(impl).search('wikimedia_commons', { text: 'hurricane', kinds: ['video'] });
  assert.equal(new URL(seen[0]).searchParams.get('gsrsearch'), 'hurricane filetype:video');
  assert.deepEqual(page.candidates.map((c) => c.kind), ['video'], 'the registry never trusts the provider filter');
});

test('101 license rules: free licenses proposed, NC/ND/non-free/unclear blocked as unknown', () => {
  const k = (code, name) => commonsLicenseKind(code, name);
  assert.equal(k('cc0', 'CC0').kind, 'cc0');
  assert.equal(k('pd', 'Public domain').kind, 'public_domain');
  assert.equal(k('cc-by-4.0', 'CC BY 4.0').kind, 'cc_by');
  assert.equal(k('cc-by-2.5-de', 'CC BY 2.5 de').kind, 'cc_by');
  const sa = k('cc-by-sa-3.0', 'CC BY-SA 3.0');
  assert.equal(sa.kind, 'cc_by_sa');
  assert.equal(sa.shareAlike, true);
  for (const [code, name] of [['cc-by-nc-2.0', 'CC BY-NC 2.0'], ['cc-by-nd-4.0', 'CC BY-ND 4.0'], ['cc-by-nc-sa-4.0', 'CC BY-NC-SA 4.0'], [null, 'CC BY-NC-ND 3.0']]) {
    const r = k(code, name);
    assert.equal(r.kind, 'unknown', name);
    assert.match(r.blockedBecause, /\(N[CD]\)/);
  }
  assert.equal(k('gfdl', 'GFDL').kind, 'unknown');
  assert.match(k('gfdl', 'GFDL').blockedBecause, /review it by hand/);
  assert.match(k(null, null).blockedBecause, /no machine-readable license/);
});

test('101 details: CC BY file yields the correct credit line; the record stays unreviewed', async () => {
  const { impl, seen } = commonsFetch();
  const d = await registry(impl).details('wikimedia_commons', '1010001');
  assert.equal(new URL(seen[0]).searchParams.get('pageids'), '1010001');
  assert.deepEqual(d.renditions.map((r) => [r.id, r.mimeType, r.width, r.height]), [
    ['original', 'image/jpeg', 4000, 3000],
    ['preview', 'image/jpeg', 640, 480],
  ]);
  assert.equal(d.renditions[0].sizeBytes, 123457);
  assert.equal(d.license.licenseKind, 'cc_by');
  assert.equal(d.license.licenseName, 'CC BY 4.0');
  assert.equal(d.license.licenseVersion, '4.0');
  assert.equal(d.license.licenseUrl, 'https://creativecommons.org/licenses/by/4.0');
  assert.equal(d.license.attributionRequired, true);
  assert.equal(
    d.license.attribution,
    '“SYN101 hurricane eye from orbit” by Synthetic Photographer, via Wikimedia Commons, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0)',
  );
  assert.equal(d.license.evidenceUrl, d.originUrl);
  assert.equal(d.license.thirdParty.flagged, false);
  // Into the 097 records: valid, unreviewed, blocked in every context.
  const asset = parseMediaAssetInput(assetInputFrom(d, d.renditions[0]));
  assert.equal(asset.provider, 'wikimedia_commons');
  assert.equal(asset.mimeType, 'image/jpeg');
  const license = parseAssetLicenseInput(licenseProposalFrom('wikimedia_commons', d.license));
  assert.equal(license.status, 'unreviewed');
  assert.equal(license.attribution, d.license.attribution);
  const gate = rightsGate({ fileSha256: null }, { ...license, fileSha256: null }, 'film');
  assert.equal(gate.usable, false);
  assert.equal(gate.credit, d.license.attribution);
});

test('101 details: share-alike, restrictions, NC, GFDL, missing author and public domain', async () => {
  const { impl } = commonsFetch();
  const r = registry(impl);
  const sa = await r.details('wikimedia_commons', '1010002');
  assert.equal(sa.license.licenseKind, 'cc_by_sa');
  assert.ok(sa.license.notes.some((n) => /Share-alike/.test(n)));
  assert.ok(sa.license.notes.some((n) => /personality rights/.test(n)));
  assert.deepEqual(sa.license.thirdParty, { flagged: true, holders: [], signals: ['restriction: personality'] });
  assert.equal(sa.renditions[0].durationMs, 42_500);
  assert.equal(sa.renditions[0].mimeType, 'video/webm');

  const nc = await r.details('wikimedia_commons', '1010003');
  assert.equal(nc.license.licenseKind, 'unknown');
  assert.equal(nc.license.licenseName, 'CC BY-NC 2.0', 'the stated license stays visible for the review');
  assert.match(nc.license.notes[0], /^Blocked: .*\(NC\)/);

  const gfdl = await r.details('wikimedia_commons', '1010005');
  assert.equal(gfdl.license.licenseKind, 'unknown');

  const anon = await r.details('wikimedia_commons', '1010006');
  assert.equal(anon.license.licenseKind, 'unknown');
  assert.match(anon.license.notes[0], /names no author/);

  const pd = await r.details('wikimedia_commons', '1010004');
  assert.equal(pd.kind, 'graphic');
  assert.equal(pd.license.licenseKind, 'public_domain');
  assert.equal(pd.license.attributionRequired, false);
  assert.match(pd.license.attribution, /by Synthetic Agency, via Wikimedia Commons, Public domain$/, 'credit offered even when not required');

  // A cleared review of an `unknown` kind is impossible (097 documentation gap).
  const cleared = parseAssetLicenseInput({ ...licenseProposalFrom('wikimedia_commons', nc.license), status: 'blocked', reason: 'NC' });
  assert.equal(rightsGate({ fileSha256: 'a'.repeat(64) }, { ...cleared, fileSha256: 'a'.repeat(64) }, 'internal_preview').usable, false);
});

test('101 details: invalid ids, missing pages, API errors and foreign hosts', async () => {
  const { impl, seen } = commonsFetch();
  const r = registry(impl);
  await assert.rejects(r.details('wikimedia_commons', 'File:Foo.jpg'), { code: 'not_found' });
  await assert.rejects(r.details('wikimedia_commons', '0123'), { code: 'not_found' });
  assert.equal(seen.length, 0, 'invalid ids never reach the API');
  await assert.rejects(r.details('wikimedia_commons', '999999'), { code: 'not_found' });
  await assert.rejects(r.details('wikimedia_commons', '1010007'), { code: 'unexpected_response' }, 'pdf is no media kind');
  const lag = commonsFetch((url, reply) => reply({ error: { code: 'maxlag', info: 'Waiting for a database server' } }));
  await assert.rejects(registry(lag.impl).search('wikimedia_commons', { text: 'storm' }), { code: 'rate_limited' });
  const other = commonsFetch((url, reply) => reply({ error: { code: 'internal_api_error' } }));
  await assert.rejects(registry(other.impl).search('wikimedia_commons', { text: 'storm' }), { code: 'http_error', apiCode: 'internal_api_error' });
  // A busy search backend gets exactly one retry; the API code is kept for diagnosis.
  let busyCalls = 0;
  const busyOnce = commonsFetch((url, reply) => (++busyCalls === 1 ? reply({ error: { code: 'search-too-busy' } }) : reply(search)));
  const recovered = await registry(busyOnce.impl).search('wikimedia_commons', { text: 'storm' });
  assert.ok(recovered.candidates.length > 0);
  assert.equal(busyCalls, 2);
  let busyAlways = 0;
  const busy = commonsFetch((url, reply) => (++busyAlways, reply({ error: { code: 'search-too-busy' } })));
  const err = await registry(busy.impl).search('wikimedia_commons', { text: 'storm' }).catch((e) => e);
  assert.equal(busyAlways, 2);
  assert.deepEqual([err.code, err.toJSON().apiCode, err.transient], ['http_error', 'search-too-busy', true]);
  const weird = commonsFetch((url, reply) => reply({ error: { code: '<script>' } }));
  await assert.rejects(registry(weird.impl).search('wikimedia_commons', { text: 'storm' }), { apiCode: 'unknown' });
  const odd = commonsFetch((url, reply) => reply({ query: { pages: 'x' } }));
  await assert.rejects(registry(odd.impl).search('wikimedia_commons', { text: 'storm' }), { code: 'unexpected_response' });
  const empty = commonsFetch((url, reply) => reply({ batchcomplete: true }));
  const none = await registry(empty.impl).search('wikimedia_commons', { text: 'zzzz' });
  assert.deepEqual([none.candidates, none.hasMore], [[], false]);
});

test('101 helpers: HTML to text, host-bound URLs, dates, credit', () => {
  assert.equal(plainText('<a href="x">A&amp;B</a> &#8211; <i>C</i>&nbsp;D &#x41;'), 'A&B – C D A');
  assert.equal(plainText('<script>alert(1)</script>ok'), 'ok');
  assert.equal(plainText(''), null);
  assert.equal(commonsUrl('//upload.wikimedia.org/a.jpg'), 'https://upload.wikimedia.org/a.jpg');
  assert.equal(commonsUrl('http://commons.wikimedia.org/wiki/File:A.jpg'), 'https://commons.wikimedia.org/wiki/File:A.jpg');
  assert.equal(commonsUrl('https://evil.example/a.jpg'), null);
  assert.equal(commonsUrl('https://user:pw@upload.wikimedia.org/a.jpg'), null);
  assert.equal(commonsUrl('https://commons.wikimedia.org/a.jpg', 'upload.wikimedia.org'), null);
  // Live format (14.12.2026): thumbnails on thumb.wikimedia.org with tracking parameters.
  assert.equal(
    commonsUrl('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/86/A.jpg/500px-A.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail', ['thumb.wikimedia.org', 'upload.wikimedia.org']),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/86/A.jpg/500px-A.jpg',
  );
  assert.equal(commonsUrl('https://thumb.wikimedia.org/x.jpg', 'upload.wikimedia.org'), null);
  assert.equal(commonsDate('2005:08:28 12:00:00'), '2005-08-28T00:00:00.000Z');
  assert.equal(commonsDate('taken 2005-02-30'), null);
  assert.equal(commonsDate('circa 1900'), null);
  assert.equal(
    commonsCredit({ title: 'T', author: 'A', licenseName: 'CC BY-SA 4.0', licenseUrl: null }),
    '“T” by A, via Wikimedia Commons, CC BY-SA 4.0',
  );
  assert.ok(commonsCredit({ title: 'x'.repeat(600), author: null, licenseName: null, licenseUrl: null }).length <= 500);
});
