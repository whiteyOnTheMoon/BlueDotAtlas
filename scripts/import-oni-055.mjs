#!/usr/bin/env node
// Roadmap 055: converts NOAA CPC's Oceanic Niño Index table (oni.ascii.txt) into
// the committed chart dataset. Deterministic: same input text → same JSON.
// Usage: node scripts/import-oni-055.mjs <oni.ascii.txt> <retrieved YYYY-MM-DD> [fromYear]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const ONI_URL = 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt';
export const SEASONS = [
  'DJF',
  'JFM',
  'FMA',
  'MAM',
  'AMJ',
  'MJJ',
  'JJA',
  'JAS',
  'ASO',
  'SON',
  'OND',
  'NDJ',
];

export function parseOni(text, fromYear = 2015) {
  const rows = [];
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^([A-Z]{3})\s+(\d{4})\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)$/);
    if (!m) continue;
    const [, season, yr, , anom] = m;
    if (!SEASONS.includes(season)) throw new Error(`unknown season ${season}`);
    if (Number(yr) >= fromYear) rows.push({ season, year: Number(yr), anomaly: Number(anom) });
  }
  if (!rows.length) throw new Error('no ONI rows parsed');
  return rows;
}

export function oniDataset(text, retrieved, fromYear = 2015) {
  return {
    id: 'noaa-cpc-oni',
    title: 'Oceanic Niño Index (ONI), 3-month running mean SST anomaly, Niño 3.4 region',
    publisher: 'NOAA Climate Prediction Center',
    url: ONI_URL,
    retrieved,
    rights: 'US Government work (NOAA), public domain',
    unit: '°C',
    referencePeriod:
      'Anomalies relative to centred 30-year base periods updated every 5 years (NOAA CPC ONI method)',
    sourceSha256: createHash('sha256').update(text).digest('hex'),
    rows: parseOni(text, fromYear),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, retrieved, from] = process.argv.slice(2);
  if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(retrieved ?? '')) {
    console.error('usage: import-oni-055.mjs <oni.ascii.txt> <YYYY-MM-DD> [fromYear]');
    process.exit(2);
  }
  const ds = oniDataset(readFileSync(file, 'utf8'), retrieved, from ? Number(from) : 2015);
  writeFileSync('docs/data/noaa-cpc-oni-2015-2026.json', JSON.stringify(ds, null, 2) + '\n');
  console.log(`${ds.rows.length} rows, sha256 ${ds.sourceSha256.slice(0, 12)}…`);
}
