// Roadmap 077: feed dates to UTC ISO strings. RSS uses RFC 822/1123 (often with
// named zones), Atom and Dublin Core use ISO 8601. Unparseable dates become null.

const ZONES: Record<string, string> = {
  UT: '+0000',
  UTC: '+0000',
  GMT: '+0000',
  Z: '+0000',
  EST: '-0500',
  EDT: '-0400',
  CST: '-0600',
  CDT: '-0500',
  MST: '-0700',
  MDT: '-0600',
  PST: '-0800',
  PDT: '-0700',
  AKST: '-0900',
  AKDT: '-0800',
  HST: '-1000',
  BST: '+0100',
  CET: '+0100',
  CEST: '+0200',
  MEZ: '+0100',
  MESZ: '+0200',
  EET: '+0200',
  EEST: '+0300',
  WET: '+0000',
  WEST: '+0100',
  JST: '+0900',
  KST: '+0900',
  IST: '+0530',
  AEST: '+1000',
  AEDT: '+1100',
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export type ParsedDate = { iso: string; assumedUtc: boolean };

function fromParts(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  offset: string | null,
) {
  let minutes = 0;
  if (offset) {
    const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
    if (!m) return null;
    minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  }
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  const t = Date.UTC(y, mo, d, h, mi, Math.min(s, 59)) - minutes * 60_000;
  return Number.isFinite(t) ? new Date(t) : null;
}

export function parseFeedDate(value: unknown): ParsedDate | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return null;

  // ISO 8601 / RFC 3339: 2026-12-13T09:30:00Z, 2026-12-13T09:30:00.123+01:00, 2026-12-13
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      text,
    );
  if (iso) {
    const zone = iso[7] ? (iso[7].toUpperCase() === 'Z' ? '+0000' : iso[7]) : null;
    const date = fromParts(
      +iso[1]!,
      +iso[2]! - 1,
      +iso[3]!,
      +(iso[4] ?? 0),
      +(iso[5] ?? 0),
      +(iso[6] ?? 0),
      zone,
    );
    return date ? { iso: date.toISOString(), assumedUtc: !zone } : null;
  }

  // RFC 822/1123: [Tue, ]13 Dec 2026 09:30[:00] GMT|+0100|EST
  const rfc =
    /^(?:[A-Za-z]{3,9},? )?(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{2,4}) (\d{1,2}):(\d{2})(?::(\d{2}))?(?: ([A-Za-z]{1,5}|[+-]\d{2}:?\d{2}))?$/.exec(
      text,
    );
  if (rfc) {
    const month = MONTHS.indexOf(rfc[2]!.slice(0, 3).toLowerCase());
    let year = +rfc[3]!;
    if (year < 100) year += year < 50 ? 2000 : 1900;
    const zoneText = rfc[7];
    let zone: string | null = null;
    if (zoneText) {
      zone = /^[+-]/.test(zoneText) ? zoneText : (ZONES[zoneText.toUpperCase()] ?? null);
      if (!zone) return null; // unknown named zone: refuse rather than guess
    }
    const date = fromParts(year, month, +rfc[1]!, +rfc[4]!, +rfc[5]!, +(rfc[6] ?? 0), zone);
    return date ? { iso: date.toISOString(), assumedUtc: !zone } : null;
  }
  return null;
}
