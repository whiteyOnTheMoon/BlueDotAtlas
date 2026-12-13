// Roadmap 055: chart specs built only from committed, sourced data
// (the film's DataRefs and the NOAA CPC ONI dataset). No hand-typed numbers.
import { SEASONS } from '../../../scripts/import-oni-055.mjs';

const sourceLine = (src) => `${src.publisher} – ${src.title}`;

function ref(doc, id) {
  const r = doc.dataRefs.find((d) => d.id === id);
  if (!r) throw new Error(`DataRef ${id} missing`);
  const src = doc.sources.find((s) => s.id === r.sourceId);
  if (!src) throw new Error(`source ${r.sourceId} of ${id} missing`);
  return { ...r, src };
}

/** ONI line: the last `seasons` 3-month seasons (El Niño 2026 build-up). */
export function oniLineSpec(oni, seasons = 24) {
  const rows = oni.rows.slice(-seasons);
  const first = rows[0];
  const last = rows.at(-1);
  return {
    kind: 'line',
    title: 'El Niño 2026: Pacific warmed fast',
    unit: '°C',
    xLabel: '3-month season (Niño 3.4 region)',
    period: `${first.season} ${first.year} – ${last.season} ${last.year} · anomaly vs. NOAA CPC 30-year base period`,
    source: `${oni.publisher} – Oceanic Niño Index (retrieved ${oni.retrieved})`,
    includeZero: true,
    points: rows.map((r) => ({ label: `${r.season} ${r.year}`, y: r.anomaly })),
  };
}

/** ONI heatmap: years × seasons; seasons not yet published stay empty. */
export function oniHeatmapSpec(oni) {
  const years = [...new Set(oni.rows.map((r) => r.year))].sort((a, b) => a - b);
  const at = new Map(oni.rows.map((r) => [`${r.year}-${r.season}`, r.anomaly]));
  return {
    kind: 'heatmap',
    title: 'Oceanic Niño Index by season',
    unit: '°C',
    period: `${years[0]}–${years.at(-1)} · anomaly vs. NOAA CPC 30-year base period · n/a = not yet published`,
    source: `${oni.publisher} – Oceanic Niño Index (retrieved ${oni.retrieved})`,
    limit: 3, // covers the full 2015–2026 range (max |ONI| 2.73), no capping
    rows: years.map(String),
    cols: SEASONS,
    cells: years.map((y) => SEASONS.map((s) => at.get(`${y}-${s}`) ?? null)),
  };
}

/** ACE comparison 2018 record vs 2026 record (central + eastern Pacific). */
export function aceBarSpec(doc) {
  const old = ref(doc, 'ace-2018');
  const now = ref(doc, 'pacific-ace-2026');
  return {
    kind: 'bar',
    title: 'Record storm energy in the Pacific',
    unit: 'Accumulated cyclone energy (ACE, 10⁴ kt²)',
    period: 'Hurricane seasons 2018 and 2026, central + eastern Pacific',
    source: sourceLine(now.src),
    bars: [
      { label: '2018 (previous record)', value: old.value },
      { label: '2026 (new record)', value: now.value, highlight: true },
    ],
  };
}

/** Polo's 24-hour intensification as a single measured value. */
export function poloCalloutSpec(doc) {
  const r = ref(doc, 'polo-plus-90kt');
  if (r.unit !== 'kt') throw new Error('polo-plus-90kt must be in kt');
  return {
    kind: 'callout',
    title: 'Hurricane Polo',
    unit: r.unit,
    value: r.value,
    signed: true,
    label: 'maximum sustained wind within 24 hours',
    context: `${r.value} kt ≈ ${Math.round(r.value * 1.852)} km/h`, // 1 kt = 1.852 km/h (exact)
    period: 'September 2026',
    source: sourceLine(r.src),
  };
}

export function hurricaneCharts(doc, oni) {
  return {
    line: oniLineSpec(oni),
    bar: aceBarSpec(doc),
    callout: poloCalloutSpec(doc),
    heatmap: oniHeatmapSpec(oni),
  };
}
