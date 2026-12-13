// Roadmap 056 acceptance: at least one map shows a place with controlled zoom and a
// plausible georeference; geodata licence documented; overlays bound to coordinates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cameraAt,
  countryAt,
  haversineKm,
  inverseMercator,
  kmPerPx,
  mapFrame,
  mercator,
  peakZoomRate,
  project,
  scaleBar,
  validateMapSpec,
  viewBounds,
  FPS,
  MAX_ZOOM_PER_SECOND,
  SAFE,
} from './maps.mjs';
import { bajaLandfallSpec } from './specs-056.mjs';
import { clipRing, BBOX } from '../../../scripts/import-geodata-056.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const geo = read('docs/data/natural-earth-eastern-pacific-056.json');
const doc = read('docs/film/hurricanes-9min-v2g.scene.json');
const N = 8 * FPS;
const spec = bajaLandfallSpec(doc, N);
const place = (n) => geo.places.find((p) => p.name === n);
const attr = (svg, role, a) =>
  [...svg.matchAll(new RegExp(`<[^>]*data-role="${role}"[^>]*>`, 'g'))].map(
    (m) => m[0].match(new RegExp(`\\s${a}="([^"]*)"`))?.[1],
  );

test('geodata: Natural Earth, public domain, pinned commit and hashes, clipped to the box', () => {
  assert.equal(geo.publisher, 'Natural Earth');
  assert.match(geo.rights, /public domain/i);
  assert.match(geo.sourceRepository, /natural-earth-vector\/tree\/[0-9a-f]{40}\/geojson$/);
  for (const h of Object.values(geo.sourceSha256)) assert.match(h, /^[0-9a-f]{64}$/);
  for (const c of geo.countries)
    for (const r of c.rings)
      for (const [lon, lat] of r)
        assert.ok(lon >= BBOX.west && lon <= BBOX.east && lat >= BBOX.south && lat <= BBOX.north);
  assert.deepEqual(
    clipRing(
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      { west: 5, east: 20, south: -5, north: 5 },
    ),
    [
      [5, 5],
      [5, 0],
      [10, 0],
      [10, 5],
      [5, 5],
    ],
  );
});

test('georeference is plausible: places in the right countries and at known distances', () => {
  assert.equal(countryAt(geo, place('La Paz').lon, place('La Paz').lat), 'Mexico');
  assert.equal(
    countryAt(geo, place('Los Angeles').lon, place('Los Angeles').lat),
    'United States of America',
  );
  assert.equal(countryAt(geo, -120, 23), null, 'open Pacific is sea');
  // Tijuana – Cabo San Lucas ≈ 1,250 km along the peninsula (great circle).
  const d = haversineKm(place('Tijuana'), place('Cabo San Lucas'));
  assert.ok(d > 1150 && d < 1350, `${d} km`);
  assert.ok(place('Cabo San Lucas').lat < place('La Paz').lat, 'Cabo lies south of La Paz');
});

test('projection round trip and scale bar match real distances', () => {
  for (const [lon, lat] of [
    [-110.32, 24.14],
    [-117.08, 32.5],
    [-99.13, 19.44],
  ]) {
    const [x, y] = mercator(lon, lat);
    const [lo, la] = inverseMercator(x, y);
    assert.ok(Math.abs(lo - lon) < 1e-9 && Math.abs(la - lat) < 1e-9);
  }
  const cam = spec.camera.at(-1);
  const sb = scaleBar(cam);
  assert.ok(sb.px >= 140 && sb.px <= 420);
  // East–west distance across the bar at the centre latitude, measured on the sphere.
  const [lon2] = inverseMercator(mercator(cam.lon, cam.lat)[0] + sb.px / (256 * 2 ** cam.zoom), 0);
  const real = haversineKm({ lon: cam.lon, lat: cam.lat }, { lon: lon2, lat: cam.lat });
  assert.ok(Math.abs(real - sb.km) / sb.km < 0.01, `${real} vs ${sb.km}`);
  assert.ok(kmPerPx(cam) > 0);
});

test('the Baja California shot is valid: controlled zoom, view always inside the data', () => {
  assert.deepEqual(validateMapSpec(spec, geo, N), []);
  for (let i = 1; i < spec.camera.length; i++)
    assert.ok(peakZoomRate(spec.camera[i - 1], spec.camera[i]) <= MAX_ZOOM_PER_SECOND);
  let prev = cameraAt(spec.camera, 0).zoom;
  for (let f = 1; f < N; f++) {
    const z = cameraAt(spec.camera, f).zoom;
    assert.ok(z >= prev - 1e-12, 'zoom never jumps back');
    assert.ok((z - prev) * FPS <= MAX_ZOOM_PER_SECOND + 1e-9, `zoom rate @${f}`);
    prev = z;
    const v = viewBounds(cameraAt(spec.camera, f));
    assert.ok(
      v.west >= geo.bbox.west &&
        v.east <= geo.bbox.east &&
        v.south >= geo.bbox.south &&
        v.north <= geo.bbox.north,
    );
  }
  // Ends focused on the peninsula: La Paz, Cabo San Lucas and Tijuana all in view.
  const end = viewBounds(spec.camera.at(-1));
  for (const n of ['La Paz', 'Cabo San Lucas', 'Tijuana']) {
    const p = place(n);
    assert.ok(p.lon > end.west && p.lon < end.east && p.lat > end.south && p.lat < end.north, n);
  }
});

test('markers and labels are bound to their coordinates in every frame and stay in the safe area', () => {
  for (const f of [150, 170, 200, N - 1]) {
    const cam = cameraAt(spec.camera, f);
    const svg = mapFrame(spec, geo, f, N);
    const lons = attr(svg, 'marker', 'data-lon').map(Number);
    const lats = attr(svg, 'marker', 'data-lat').map(Number);
    const xs = attr(svg, 'marker', 'data-x').map(Number);
    const ys = attr(svg, 'marker', 'data-y').map(Number);
    lons.forEach((lon, i) => {
      const [x, y] = project(lon, lats[i], cam);
      assert.ok(Math.abs(x - xs[i]) < 0.01 && Math.abs(y - ys[i]) < 0.01);
      assert.ok(x >= SAFE.left && x <= SAFE.right && y >= SAFE.top && y <= SAFE.bottom);
    });
  }
  assert.equal(attr(mapFrame(spec, geo, N - 1, N), 'marker', 'data-lon').length, 3);
  assert.equal(
    attr(mapFrame(spec, geo, 0, N), 'marker', 'data-lon').length,
    0,
    'markers appear late',
  );
});

test('graticule labels sit on the projected parallels and meridians', () => {
  const f = N - 1;
  const cam = cameraAt(spec.camera, f);
  const svg = mapFrame(spec, geo, f, N);
  const lats = attr(svg, 'latlabel', 'data-lat').map(Number);
  assert.ok(lats.length >= 1);
  for (const m of svg.matchAll(/<text x="20" y="([\d.]+)"[^>]*data-lat="(-?\d+)"/g)) {
    const [, y] = project(0, Number(m[2]), cam);
    assert.ok(Math.abs(Number(m[1]) + 8 - y) < 0.1);
  }
  assert.ok(attr(svg, 'lonlabel', 'data-lon').map(Number).includes(-110));
});

test('every frame carries title, content source and map licence', () => {
  for (const f of [0, 60, 120, N - 1]) {
    const svg = mapFrame(spec, geo, f, N);
    assert.match(svg, /data-role="title">Polo reached the coast of Baja California</);
    assert.match(
      svg,
      /data-role="source">Source: NASA Scientific Visualization Studio – Hurricane Polo Makes Landfall in Baja California</,
    );
    assert.match(
      svg,
      /data-role="attribution">Map data: Made with Natural Earth \(public domain\)/,
    );
  }
});

test('implausible specs are refused', () => {
  const bad = (patch) => validateMapSpec({ ...spec, ...patch }, geo, N);
  assert.ok(
    bad({
      camera: [
        { frame: 0, lon: -105, lat: 22, zoom: 5.5 },
        { frame: 30, lon: -110, lat: 24, zoom: 7.5 },
      ],
    }).some((e) => /levels\/s/.test(e)),
  );
  assert.ok(
    bad({ camera: [{ frame: 0, lon: -105, lat: 22, zoom: 4 }] }).some((e) =>
      /leaves the data coverage/.test(e),
    ),
  );
  assert.ok(
    bad({ markers: [{ place: 'Atlantis' }] }).some((e) => /not in the map dataset/.test(e)),
  );
  assert.ok(
    bad({ markers: [{ lon: -120, lat: 23, label: 'Sea point' }] }).some((e) =>
      /not on land/.test(e),
    ),
  );
  assert.ok(
    bad({ labels: [{ text: 'PACIFIC', lon: -110.3, lat: 24.1, on: 'sea' }] }).some((e) =>
      /should be at sea/.test(e),
    ),
  );
  assert.ok(bad({ source: '' }).some((e) => /source is required/.test(e)));
  assert.throws(() => mapFrame({ ...spec, source: '' }, geo, 0, N), /invalid map spec/);
});

test('rendering is deterministic', () => {
  assert.equal(
    mapFrame(spec, geo, 123, N),
    mapFrame(structuredClone(spec), structuredClone(geo), 123, N),
  );
});
