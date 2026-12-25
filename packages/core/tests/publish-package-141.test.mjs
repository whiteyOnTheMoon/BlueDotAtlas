// Roadmap 141: the publish package is built only from what the film contains. Synthetic data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPublishPackage,
  chaptersFor,
  composeDescription,
  packageIssues,
  tagsFor,
} from '../dist/publish-package.js';

const input = {
  title: 'Drought in Arkansas: <Why> the Rivers Fell',
  sections: [
    { id: 's-hook', title: 'A river runs dry', texts: ['The Arkansas River fell to a record low.', 'Barges stopped.'] },
    { id: 's-context', title: 'Where it happened', texts: ['Arkansas lies in the south.'] },
    { id: 's-event', title: 'The summer of 2025', texts: ['Rain stayed away for weeks.'] },
    { id: 's-end', title: 'What it means', texts: ['Droughts will return.'] },
  ],
  citedClaimIds: ['c1', 'c3'],
  scenes: [
    { sectionId: 's-hook', start: 0.4, end: 30, assetIds: ['a1'] },
    { sectionId: 's-context', start: 30, end: 70, assetIds: ['a2'] },
    { sectionId: 's-event', start: 70, end: 75, assetIds: [] },
    { sectionId: 's-end', start: 75, end: 120, assetIds: ['a1'] },
  ],
  durationSeconds: 120,
  sources: [
    { publisher: 'NOAA', url: 'https://www.noaa.gov/x', claimIds: ['c1'] },
    { publisher: 'USGS', url: 'https://www.usgs.gov/y', claimIds: ['c2'] },
    { publisher: 'NOAA', url: 'https://www.noaa.gov/x', claimIds: ['c3'] },
  ],
  media: [
    { id: 'a1', title: 'River at low water', provider: 'nasa_images', originUrl: 'https://images.nasa.gov/a1', creator: 'NASA', credit: 'NASA/GSFC', licenseName: 'Public domain', licenseUrl: null },
    { id: 'a2', title: 'Map', provider: 'wikimedia_commons', originUrl: 'https://commons.wikimedia.org/a2', creator: 'Jane', credit: null, licenseName: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
    { id: 'a3', title: 'Unused', provider: 'nasa_images', originUrl: 'https://images.nasa.gov/a3', creator: null, credit: null, licenseName: null, licenseUrl: null },
  ],
  topic: { places: ['Arkansas'], categoryLabel: 'Drought', event: 'drought' },
  dataAsOf: '20 August 2025',
};

test('141: package uses only cited sources and media shown in the film', () => {
  const p = buildPublishPackage(input);
  assert.equal(p.title, 'Drought in Arkansas: Why the Rivers Fell');
  assert.deepEqual(p.sources, [{ publisher: 'NOAA', url: 'https://www.noaa.gov/x' }]);
  assert.deepEqual(p.credits.map((c) => c.line), ['NASA/GSFC · Public domain', 'Jane · CC BY 4.0']);
  assert.equal(p.summary, 'The Arkansas River fell to a record low. Barges stopped.');
  assert.equal(p.affiliate, '');
});

test('141: chapters start at 0:00, merge chapters under 10 s', () => {
  const c = chaptersFor(input.sections, input.scenes, 120);
  assert.deepEqual(c.map((x) => [x.start, x.title]), [
    [0, 'A river runs dry'],
    [30, 'Where it happened'],
    [70, 'The summer of 2025'],
  ]);
});

test('141: description has chapters, sources, credits; no angle brackets; fits YouTube', () => {
  const p = buildPublishPackage(input);
  const d = composeDescription({ ...p, affiliate: 'Gear I use: https://example.org/gear' }, input.dataAsOf);
  assert.match(d, /Data as of 20 August 2025\./);
  assert.match(d, /Chapters\n0:00 A river runs dry\n0:30 Where it happened\n1:10 The summer of 2025/);
  assert.match(d, /Sources\n• NOAA: https:\/\/www\.noaa\.gov\/x/);
  assert.match(d, /Footage and images\n• River at low water — NASA\/GSFC · Public domain \(https:\/\/images\.nasa\.gov\/a1\)/);
  assert.match(d, /Gear I use/);
  assert.doesNotMatch(d, /[<>]/);
  assert.deepEqual(packageIssues({ title: p.title, description: d, tags: p.tags }), []);
});

test('141: tags stay within 500 characters, no duplicates', () => {
  const tags = tagsFor({ title: 'A '.repeat(10) + 'x'.repeat(90) + ' ' + 'word '.repeat(200), topic: { places: Array.from({ length: 60 }, (_, i) => `Place number ${i}`), categoryLabel: null } });
  const total = tags.reduce((n, t, i) => n + t.length + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0), 0);
  assert.ok(total <= 500, String(total));
  assert.equal(new Set(tags.map((t) => t.toLowerCase())).size, tags.length);
});

test('141: hard YouTube limits are reported', () => {
  const issues = packageIssues({ title: 'x'.repeat(101), description: 'é'.repeat(2600), tags: ['<a>'] });
  assert.deepEqual(issues.map((i) => i.field).sort(), ['description', 'description', 'title']);
});
