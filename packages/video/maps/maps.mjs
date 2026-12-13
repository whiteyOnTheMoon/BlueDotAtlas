// Roadmap 056: Earth/map prototype as deterministic 1920×1080 SVG frames.
//
// - Geodata: Natural Earth (public domain), clipped and committed with hashes
//   (docs/data/natural-earth-eastern-pacific-056.json). No tile servers, no keys.
// - Projection: Web Mercator. A camera is {lon, lat, zoom}; zoom is a web-map
//   zoom level (world width = 256 · 2^zoom px).
// - Camera moves between keyframes with an ease-in-out curve; zoom is interpolated
//   linearly in zoom levels (= logarithmically in scale), so zoom speed feels even.
//   `validateMapSpec` limits the zoom speed and keeps the whole view inside the
//   dataset coverage in every frame (no blank edges, no invented coastline).
// - Markers and labels are bound to lon/lat and re-projected every frame.
// - A graticule with degree labels and a scale bar show the georeference.

export const W = 1920;
export const H = 1080;
export const FPS = 30;
export const TILE = 256;
/** Controlled zoom: at most 1 zoom level (×2 scale) per second at the fastest moment. */
export const MAX_ZOOM_PER_SECOND = 1;
export const ZOOM_RANGE = [3, 10];
/** Map area not covered by the title bar (top) and the source band (bottom), with 96 px side margins. */
export const SAFE = { left: 96, right: W - 96, top: 210, bottom: H - 190 };
const EARTH_KM = 40075.017; // equatorial circumference (WGS84)
const FONT = 'DejaVu Sans';
const C = {
  ocean: '#08243a',
  land: '#1f4a3f',
  border: '#5f8f7f',
  coast: '#8fc7b0',
  grid: '#2b4f6e',
  gridText: '#7fa9c9',
  text: '#f2f9ff',
  muted: '#9fdff0',
  brand: '#37d6c4',
  marker: '#ffc178',
  shadow: '#04121e',
};

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** lon/lat → normalised Web Mercator (0..1, y down). */
export function mercator(lon, lat) {
  const s = Math.sin((lat * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}
export function inverseMercator(x, y) {
  return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

/** Screen position of a coordinate for a camera. */
export function project(lon, lat, cam) {
  const [x, y] = mercator(lon, lat);
  const [cx, cy] = mercator(cam.lon, cam.lat);
  const scale = TILE * 2 ** cam.zoom;
  return [(x - cx) * scale + W / 2, (y - cy) * scale + H / 2];
}

/** lon/lat box the camera shows. */
export function viewBounds(cam) {
  const [cx, cy] = mercator(cam.lon, cam.lat);
  const scale = TILE * 2 ** cam.zoom;
  const [west, north] = inverseMercator(cx - W / 2 / scale, cy - H / 2 / scale);
  const [east, south] = inverseMercator(cx + W / 2 / scale, cy + H / 2 / scale);
  return { west, south, east, north };
}

const smooth = (t) => 0.5 - Math.cos(Math.PI * clamp01(t)) / 2; // ease-in-out, peak slope π/2

/** Camera at a frame from keyframes [{frame, lon, lat, zoom}] (sorted by frame). */
export function cameraAt(keys, frame) {
  if (frame <= keys[0].frame) return { lon: keys[0].lon, lat: keys[0].lat, zoom: keys[0].zoom };
  const last = keys.at(-1);
  if (frame >= last.frame) return { lon: last.lon, lat: last.lat, zoom: last.zoom };
  const i = keys.findIndex((k) => k.frame > frame) - 1;
  const a = keys[i];
  const b = keys[i + 1];
  const t = smooth((frame - a.frame) / (b.frame - a.frame));
  // Centre moves in Mercator space (straight line on screen), zoom in zoom levels.
  const [ax, ay] = mercator(a.lon, a.lat);
  const [bx, by] = mercator(b.lon, b.lat);
  const [lon, lat] = inverseMercator(ax + (bx - ax) * t, ay + (by - ay) * t);
  return { lon, lat, zoom: a.zoom + (b.zoom - a.zoom) * t };
}

/** Peak zoom speed (levels per second) of a keyframe segment with the ease curve. */
export const peakZoomRate = (a, b) =>
  ((Math.PI / 2) * Math.abs(b.zoom - a.zoom)) / ((b.frame - a.frame) / FPS);

/** Kilometres per screen pixel at the camera centre. */
export const kmPerPx = (cam) =>
  (EARTH_KM * Math.cos((cam.lat * Math.PI) / 180)) / (TILE * 2 ** cam.zoom);

/** Great-circle distance in km (haversine, mean radius 6371.0088 km). */
export function haversineKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** Ray-casting point-in-ring test (lon/lat). */
export function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Country containing the point, or null for the sea. */
export const countryAt = (geo, lon, lat) =>
  geo.countries.find((c) => c.rings.some((r) => inRing(lon, lat, r)))?.name ?? null;

/** 1:50m coastlines are generalised; coastal towns may sit just off the drawn shore. */
export const COAST_TOLERANCE_KM = 5;

/** Distance in km from a point to the nearest drawn coastline/border (local flat approximation). */
export function distanceToLandKm(geo, lon, lat) {
  if (countryAt(geo, lon, lat)) return 0;
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (const c of geo.countries)
    for (const r of c.rings)
      for (let i = 1; i < r.length; i++) {
        const ax = (r[i - 1][0] - lon) * kx;
        const ay = (r[i - 1][1] - lat) * ky;
        const bx = (r[i][0] - lon) * kx;
        const by = (r[i][1] - lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const t = dx || dy ? clamp01(-(ax * dx + ay * dy) / (dx * dx + dy * dy)) : 0;
        best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
      }
  return best;
}

/** Resolves a marker to coordinates; named places must come from the dataset. */
export function resolveMarker(geo, m) {
  if (m.place) {
    const p = geo.places.find((x) => x.name === m.place);
    if (!p) throw new Error(`place "${m.place}" is not in the map dataset`);
    return { ...m, lon: p.lon, lat: p.lat, label: m.label ?? p.name };
  }
  return m;
}

/** Returns human-readable problems; an empty list means the map may be rendered. */
export function validateMapSpec(spec, geo, frames) {
  const e = [];
  for (const k of ['title', 'source'])
    if (typeof spec[k] !== 'string' || !spec[k].trim()) e.push(`${k} is required`);
  if (!geo?.attribution || !geo?.rights) e.push('map dataset needs attribution and rights');
  const keys = spec.camera ?? [];
  if (keys.length < 1) e.push('camera needs ≥ 1 keyframe');
  keys.forEach((k, i) => {
    if (!(k.zoom >= ZOOM_RANGE[0] && k.zoom <= ZOOM_RANGE[1]))
      e.push(`camera[${i}] zoom ${k.zoom} outside ${ZOOM_RANGE.join('–')}`);
    if (i && k.frame <= keys[i - 1].frame) e.push(`camera[${i}] frames must increase`);
    if (i && peakZoomRate(keys[i - 1], k) > MAX_ZOOM_PER_SECOND)
      e.push(
        `camera[${i - 1}→${i}] zooms ${r2(peakZoomRate(keys[i - 1], k))} levels/s (max ${MAX_ZOOM_PER_SECOND})`,
      );
  });
  if (e.length) return e;
  // Whole view inside the dataset coverage in every frame.
  for (let f = 0; f < frames; f += 5) {
    const v = viewBounds(cameraAt(keys, f));
    const b = geo.bbox;
    if (v.west < b.west || v.east > b.east || v.south < b.south || v.north > b.north) {
      e.push(
        `frame ${f}: view ${JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r2(x)])))} leaves the data coverage`,
      );
      break;
    }
  }
  for (const m of spec.markers ?? []) {
    try {
      const r = resolveMarker(geo, m);
      if (!(Math.abs(r.lat) <= 85 && Math.abs(r.lon) <= 180))
        e.push(`marker ${r.label}: invalid coordinate`);
      if (r.onLand !== false && distanceToLandKm(geo, r.lon, r.lat) > COAST_TOLERANCE_KM)
        e.push(`marker ${r.label} is not on land (> ${COAST_TOLERANCE_KM} km from the coast)`);
    } catch (err) {
      e.push(err.message);
    }
  }
  // Markers and labels must be inside the safe area for every frame in which they are visible.
  const inSafe = ([x, y]) => x >= SAFE.left && x <= SAFE.right && y >= SAFE.top && y <= SAFE.bottom;
  for (const item of [...(spec.markers ?? []), ...(spec.labels ?? [])]) {
    let r;
    try {
      r = resolveMarker(geo, item);
    } catch {
      continue;
    }
    for (let f = r.from ?? 0; f < frames; f += 5) {
      if (!inSafe(project(r.lon, r.lat, cameraAt(keys, f)))) {
        e.push(`${r.label ?? r.text} leaves the safe area at frame ${f}`);
        break;
      }
    }
  }
  for (const l of spec.labels ?? []) {
    const land = countryAt(geo, l.lon, l.lat);
    if (l.on === 'sea' && land) e.push(`label "${l.text}" should be at sea but lies in ${land}`);
    if (l.on === 'land' && !land) e.push(`label "${l.text}" should be on land but lies at sea`);
  }
  return e;
}

const NICE_KM = [10, 20, 50, 100, 200, 250, 500, 1000, 2000];
/** Scale bar: a round distance whose bar is 140–420 px long at the centre latitude. */
export function scaleBar(cam) {
  const kpp = kmPerPx(cam);
  const km = NICE_KM.find((d) => d / kpp >= 140) ?? NICE_KM.at(-1);
  return { km, px: km / kpp };
}

const GRID_STEPS = [10, 5, 2, 1];
export function gridStep(cam) {
  const v = viewBounds(cam);
  return GRID_STEPS.find((s) => (v.east - v.west) / s <= 12) ?? 1;
}

function ringPath(ring, cam) {
  let d = '';
  ring.forEach(([lon, lat], i) => {
    const [x, y] = project(lon, lat, cam);
    d += `${i ? 'L' : 'M'}${r1(x)} ${r1(y)}`;
  });
  return `${d}Z`;
}

const fade = (frame, from, len = 12) => r2(clamp01((frame - from) / len));

/** One frame of a map shot. */
export function mapFrame(spec, geo, frame, frames) {
  const errors = validateMapSpec(spec, geo, frames);
  if (errors.length)
    throw new Error(`invalid map spec "${spec?.title ?? '?'}": ${errors.join('; ')}`);
  return renderMap(spec, geo, frame);
}

function renderMap(spec, geo, frame) {
  const cam = cameraAt(spec.camera, frame);
  const v = viewBounds(cam);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<rect width="${W}" height="${H}" fill="${C.ocean}"/>`;
  const visible = (ring) =>
    ring.some(
      ([lon, lat]) =>
        lon >= v.west - 2 && lon <= v.east + 2 && lat >= v.south - 2 && lat <= v.north + 2,
    );
  for (const c of geo.countries) {
    const d = c.rings
      .filter(visible)
      .map((r) => ringPath(r, cam))
      .join('');
    if (d)
      s += `<path d="${d}" fill="${C.land}" stroke="${C.border}" stroke-width="1.5" stroke-linejoin="round" data-role="country" data-iso="${c.iso}"/>`;
  }
  // Graticule with degree labels (georeference).
  const step = gridStep(cam);
  for (let lon = Math.ceil(v.west / step) * step; lon <= v.east; lon += step) {
    const [x] = project(lon, 0, cam);
    s += `<line x1="${r1(x)}" y1="0" x2="${r1(x)}" y2="${H}" stroke="${C.grid}" stroke-width="1" stroke-dasharray="6 8"/>`;
    // Label only away from the corners (lat labels, scale bar).
    if (x >= SAFE.left + 40 && x <= SAFE.right - 60)
      s += `<text x="${r1(x + 8)}" y="${H - 104}" font-size="22" fill="${C.gridText}" font-family="${FONT}" data-role="lonlabel" data-lon="${lon}">${Math.abs(lon)}°${lon < 0 ? 'W' : lon > 0 ? 'E' : ''}</text>`;
  }
  for (let lat = Math.ceil(v.south / step) * step; lat <= v.north; lat += step) {
    const [, y] = project(0, lat, cam);
    s += `<line x1="0" y1="${r1(y)}" x2="${W}" y2="${r1(y)}" stroke="${C.grid}" stroke-width="1" stroke-dasharray="6 8"/>`;
    // Label only inside the safe band (not under the title bar or the source band).
    if (y >= SAFE.top && y <= SAFE.bottom)
      s += `<text x="20" y="${r1(y - 8)}" font-size="22" fill="${C.gridText}" font-family="${FONT}" data-role="latlabel" data-lat="${lat}">${Math.abs(lat)}°${lat < 0 ? 'S' : lat > 0 ? 'N' : ''}</text>`;
  }
  for (const l of spec.labels ?? []) {
    const a = fade(frame, l.from ?? 0);
    if (!a) continue;
    const [x, y] = project(l.lon, l.lat, cam);
    s += `<text x="${r1(x)}" y="${r1(y)}" font-size="${l.size ?? 34}" fill="${l.on === 'sea' ? C.gridText : C.text}" font-family="${FONT}" font-style="${l.on === 'sea' ? 'italic' : 'normal'}" text-anchor="middle" letter-spacing="3" opacity="${a}" data-role="label" data-lon="${l.lon}" data-lat="${l.lat}">${esc(l.text)}</text>`;
  }
  for (const raw of spec.markers ?? []) {
    const m = resolveMarker(geo, raw);
    const a = fade(frame, m.from ?? 0);
    if (!a) continue;
    const [x, y] = project(m.lon, m.lat, cam);
    const pulse = ((frame - (m.from ?? 0)) % FPS) / FPS; // 1-s pulse ring
    const dx = m.labelSide === 'left' ? -22 : 22;
    s +=
      `<g opacity="${a}" data-role="marker" data-lon="${m.lon}" data-lat="${m.lat}" data-x="${r2(x)}" data-y="${r2(y)}">` +
      `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(10 + 26 * pulse)}" fill="none" stroke="${C.marker}" stroke-width="3" opacity="${r2(1 - pulse)}"/>` +
      `<circle cx="${r1(x)}" cy="${r1(y)}" r="10" fill="${C.marker}" stroke="${C.shadow}" stroke-width="3"/>` +
      `<text x="${r1(x + dx)}" y="${r1(y + 10)}" font-size="32" font-weight="bold" fill="${C.text}" stroke="${C.shadow}" stroke-width="6" paint-order="stroke" font-family="${FONT}" text-anchor="${dx < 0 ? 'end' : 'start'}">${esc(m.label)}</text></g>`;
  }
  // Chrome: title, scale bar, north, attribution and source.
  const sb = scaleBar(cam);
  s +=
    `<rect x="0" y="0" width="${W}" height="190" fill="${C.shadow}" opacity="0.55"/>` +
    `<text x="96" y="92" font-size="28" fill="${C.brand}" font-family="${FONT}" letter-spacing="2">BLUEDOTATLAS / MAP</text>` +
    `<text x="96" y="150" font-size="46" font-weight="bold" fill="${C.text}" font-family="${FONT}" data-role="title">${esc(spec.title)}</text>` +
    `<g data-role="scalebar" data-km="${sb.km}" data-px="${r2(sb.px)}"><rect x="96" y="${H - 150}" width="${r1(sb.px)}" height="8" fill="${C.text}"/>` +
    `<text x="96" y="${H - 162}" font-size="24" fill="${C.text}" font-family="${FONT}">${sb.km} km</text></g>` +
    `<text x="${W - 96}" y="250" font-size="30" font-weight="bold" fill="${C.text}" font-family="${FONT}" text-anchor="middle">N</text>` +
    `<path d="M${W - 96} 258 l-12 34 l12 -8 l12 8 z" fill="${C.text}"/>` +
    `<rect x="0" y="${H - 90}" width="${W}" height="90" fill="${C.shadow}" opacity="0.7"/>` +
    `<text x="96" y="${H - 50}" font-size="24" fill="${C.muted}" font-family="${FONT}" data-role="source">Source: ${esc(spec.source)}</text>` +
    `<text x="96" y="${H - 18}" font-size="20" fill="${C.gridText}" font-family="${FONT}" data-role="attribution">Map data: ${esc(geo.attribution)} (public domain) · Web Mercator</text>`;
  return `${s}</svg>`;
}
