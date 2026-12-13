#!/usr/bin/env node
// Roadmap 056: cuts the committed map dataset out of Natural Earth (public domain).
// Countries (1:50m) clipped to a lon/lat box, coordinates rounded to 0.01° (~1 km),
// plus named places (1:10m populated places). Deterministic for the same input.
// Usage: node scripts/import-geodata-056.mjs <ne_50m_admin_0_countries.geojson>
//          <ne_10m_populated_places_simple.geojson> <natural-earth commit sha>
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const BBOX = { west: -135, south: 5, east: -75, north: 40 };
// [name, first-level region]: the region disambiguates places with the same name.
export const PLACES = [
  ['Tijuana', 'Baja California'],
  ['Mexicali', 'Baja California'],
  ['Ensenada', 'Baja California'],
  ['La Paz', 'Baja California Sur'],
  ['Cabo San Lucas', 'Baja California Sur'],
  ['Mazatlán', 'Sinaloa'],
  ['Acapulco', 'Guerrero'],
  ['Mexico City', 'Distrito Federal'],
  ['Los Angeles', 'California'],
];

const round = (v) => Math.round(v * 100) / 100;

/** Sutherland–Hodgman clip of one closed ring against the box. */
export function clipRing(ring, box) {
  const edges = [
    [(p) => p[0] >= box.west, (a, b) => cross(a, b, 0, box.west)],
    [(p) => p[0] <= box.east, (a, b) => cross(a, b, 0, box.east)],
    [(p) => p[1] >= box.south, (a, b) => cross(a, b, 1, box.south)],
    [(p) => p[1] <= box.north, (a, b) => cross(a, b, 1, box.north)],
  ];
  let out = ring.slice(0, -1);
  for (const [inside, hit] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      if (inside(cur)) {
        if (!inside(prev)) out.push(hit(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(hit(prev, cur));
    }
    if (!out.length) return null;
  }
  const r = out
    .map(([x, y]) => [round(x), round(y)])
    .filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
  if (r.length < 3) return null;
  r.push(r[0]);
  return r;
}
function cross(a, b, axis, v) {
  const t = (v - a[axis]) / (b[axis] - a[axis]);
  const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  p[axis] = v;
  return p;
}

export function buildGeodata(countriesText, placesText, commit) {
  const sha = (t) => createHash('sha256').update(t).digest('hex');
  const countries = [];
  for (const f of JSON.parse(countriesText).features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const rings = [];
    for (const poly of polys) {
      const outer = clipRing(poly[0], BBOX);
      if (outer) rings.push(outer); // holes are irrelevant at this scale (lakes are not drawn)
    }
    if (rings.length) countries.push({ name: f.properties.NAME, iso: f.properties.ADM0_A3, rings });
  }
  countries.sort((a, b) => a.iso.localeCompare(b.iso));
  const places = JSON.parse(placesText)
    .features.map((f) => f.properties)
    .filter((p) => PLACES.some(([n, r]) => n === p.name && r === p.adm1name))
    .map((p) => ({
      name: p.name,
      region: p.adm1name,
      country: p.adm0name,
      lon: round(p.longitude),
      lat: round(p.latitude),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    id: 'natural-earth-eastern-pacific',
    title: 'Natural Earth 1:50m countries (clipped) and 1:10m populated places',
    publisher: 'Natural Earth',
    url: 'https://www.naturalearthdata.com/',
    sourceRepository: `https://github.com/nvkelso/natural-earth-vector/tree/${commit}/geojson`,
    rights:
      'Public domain (Natural Earth terms of use); credit line used: "Made with Natural Earth"',
    attribution: 'Made with Natural Earth',
    projection: 'WGS84 lon/lat, displayed in Web Mercator',
    precisionDegrees: 0.01,
    bbox: BBOX,
    sourceSha256: { countries: sha(countriesText), places: sha(placesText) },
    countries,
    places,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [c, p, commit] = process.argv.slice(2);
  if (!c || !p || !/^[0-9a-f]{40}$/.test(commit ?? '')) {
    console.error(
      'usage: import-geodata-056.mjs <countries.geojson> <places.geojson> <commit sha>',
    );
    process.exit(2);
  }
  const ds = buildGeodata(readFileSync(c, 'utf8'), readFileSync(p, 'utf8'), commit);
  writeFileSync('docs/data/natural-earth-eastern-pacific-056.json', JSON.stringify(ds) + '\n');
  console.log(`${ds.countries.length} countries, ${ds.places.length} places`);
}
