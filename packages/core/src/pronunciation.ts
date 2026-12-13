/**
 * Roadmap 125: pronunciation dictionary. Science terms, agencies, ocean and place names,
 * coordinates, numbers and units are rewritten into what the voice should say, before the
 * text reaches the provider. Each provider gets the hint it understands: Gemini and the test
 * fixture read a respelling; Kokoro (offline) reads IPA in its `[word](/ipa/)` markup. A
 * project may override or add entries per video; the defaults stay versioned here.
 */
export const PRONUNCIATION_VERSION = 'pronunciation-125-v1';

export const pronunciationKinds = [
  'acronym',
  'agency',
  'place',
  'scientific',
  'unit',
  'term',
] as const;
export type PronunciationKind = (typeof pronunciationKinds)[number];

export type PronunciationEntry = {
  /** The written form, matched as a whole word (case-insensitive unless caseSensitive). */
  term: string;
  /**
   * Natural respelling read by providers without phoneme input, e.g. "Noah" for NOAA. Avoid
   * capitals: Gemini spells capital letters out.
   */
  say: string;
  /** Optional IPA for providers with phoneme input (Kokoro). */
  ipa?: string;
  kind: PronunciationKind;
  caseSensitive?: boolean;
  note?: string;
};

/** Defaults for BlueDotAtlas films (English narration). */
export const DEFAULT_PRONUNCIATIONS: PronunciationEntry[] = [
  { term: 'NASA', say: 'Nassa', ipa: 'nˈæsə', kind: 'agency', caseSensitive: true },
  { term: 'NOAA', say: 'Noah', ipa: 'nˈoʊə', kind: 'agency', caseSensitive: true },
  { term: 'NHC', say: 'N H C', kind: 'agency', caseSensitive: true },
  { term: 'ESA', say: 'E S A', kind: 'agency', caseSensitive: true },
  { term: 'USGS', say: 'U S G S', kind: 'agency', caseSensitive: true },
  { term: 'NESDIS', say: 'Nezdis', kind: 'agency', caseSensitive: true },
  { term: 'ENSO', say: 'Enso', ipa: 'ˈɛnsoʊ', kind: 'acronym', caseSensitive: true },
  { term: 'GOES', say: 'goes', kind: 'acronym', caseSensitive: true },
  { term: 'MODIS', say: 'Moe-dis', kind: 'acronym', caseSensitive: true },
  { term: 'VIIRS', say: 'Veers', kind: 'acronym', caseSensitive: true },
  { term: 'El Niño', say: 'El Neen-yo', ipa: 'ɛl nˈiːnjoʊ', kind: 'scientific' },
  { term: 'El Nino', say: 'El Neen-yo', ipa: 'ɛl nˈiːnjoʊ', kind: 'scientific' },
  { term: 'La Niña', say: 'La Neen-ya', ipa: 'lɑː nˈiːnjə', kind: 'scientific' },
  { term: 'La Nina', say: 'La Neen-ya', ipa: 'lɑː nˈiːnjə', kind: 'scientific' },
  { term: 'Coriolis', say: 'Core-ee-oh-lis', ipa: 'kɔːɹiˈoʊlɪs', kind: 'scientific' },
  { term: 'cumulonimbus', say: 'cue-mew-low-nim-bus', kind: 'scientific' },
  { term: 'Saffir-Simpson', say: 'Saffeer Simpson', kind: 'scientific' },
  { term: 'chlorophyll', say: 'klor-o-fill', kind: 'scientific' },
  { term: 'Copernicus', say: 'Co-pur-nicus', kind: 'agency' },
  { term: 'Sentinel-2', say: 'Sentinel two', kind: 'acronym' },
  { term: 'Sentinel-3', say: 'Sentinel three', kind: 'acronym' },
  { term: 'Yucatán', say: 'Yoo-ka-tan', kind: 'place' },
  { term: 'Gulf of Guinea', say: 'Gulf of Ginny', kind: 'place' },
];

const UNITS: [RegExp, string][] = [
  [/\bkm\/h\b/g, 'kilometres per hour'],
  [/\bm\/s\b/g, 'metres per second'],
  [/\bmph\b/g, 'miles per hour'],
  [/\bhPa\b/g, 'hectopascals'],
  [/\bmb\b/g, 'millibars'],
  [/\bkt\b/g, 'knots'],
  [/\bkm²/g, 'square kilometres'],
  [/\bkm\b/g, 'kilometres'],
  [/\bcm\b/g, 'centimetres'],
  [/\bmm\b/g, 'millimetres'],
];
const HEMISPHERE: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west' };

/**
 * Coordinates, temperatures, percentages, thousands separators and units after a number.
 * Units are only spelled out directly after a number, so "mm" in a name stays as written.
 */
export function speakNumbers(text: string): string {
  let out = text
    .replace(/(\d+(?:\.\d+)?)\s?°\s?([NSEW])\b/g, (_, n, h) => `${n} degrees ${HEMISPHERE[h]}`)
    .replace(
      /(-?\d+(?:\.\d+)?)\s?°\s?C\b/g,
      (_, n) => `${n.replace('-', 'minus ')} degrees Celsius`,
    )
    .replace(
      /(-?\d+(?:\.\d+)?)\s?°\s?F\b/g,
      (_, n) => `${n.replace('-', 'minus ')} degrees Fahrenheit`,
    )
    .replace(/(\d+(?:\.\d+)?)\s?%/g, '$1 percent')
    .replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m) => m.replace(/,/g, ''));
  for (const [re, word] of UNITS) {
    out = out.replace(
      new RegExp(`(\\d(?:[\\d.]*\\d)?)\\s?${re.source}`, 'g'),
      (_, n) => `${n} ${word}`,
    );
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Project entries replace defaults with the same term (case-insensitive). */
export function mergePronunciations(
  overrides: PronunciationEntry[],
  defaults: PronunciationEntry[] = DEFAULT_PRONUNCIATIONS,
): (PronunciationEntry & { source: 'default' | 'project' })[] {
  const key = (t: string) => t.trim().toLowerCase();
  const mine = new Map(overrides.map((e) => [key(e.term), e]));
  return [
    ...defaults
      .filter((e) => !mine.has(key(e.term)))
      .map((e) => ({ ...e, source: 'default' as const })),
    ...overrides.map((e) => ({ ...e, source: 'project' as const })),
  ];
}

export type PronunciationResult = {
  spokenText: string;
  applied: { term: string; say: string; source: 'default' | 'project' }[];
};

/**
 * Rewrites `text` for one provider. Longer terms match first ("El Niño" before "El"); every
 * term is matched as a whole word. Numbers and units are spoken out first.
 */
export function applyPronunciations(
  text: string,
  overrides: PronunciationEntry[],
  provider: string,
): PronunciationResult {
  const entries = mergePronunciations(overrides).sort((a, b) => b.term.length - a.term.length);
  const applied: PronunciationResult['applied'] = [];
  const slots: string[] = [];
  let out = speakNumbers(text);
  for (const e of entries) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escape(e.term)}(?![\\p{L}\\p{N}])`,
      e.caseSensitive ? 'gu' : 'giu',
    );
    out = out.replace(re, (match) => {
      if (!applied.some((a) => a.term === e.term))
        applied.push({ term: e.term, say: e.say, source: e.source });
      const hint = provider === 'kokoro' && e.ipa ? `[${match}](/${e.ipa}/)` : e.say;
      // Placeholders keep a replacement from being rewritten again by a shorter term.
      slots.push(hint);
      return `\u0000${slots.length - 1}\u0000`;
    });
  }
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[Number(i)]!);
  return { spokenText: out, applied };
}

/** Validates project entries; returns the normalised list or the first problem. */
export function normalisePronunciations(
  input: unknown,
): { ok: true; entries: PronunciationEntry[] } | { ok: false; message: string } {
  if (!Array.isArray(input) || input.length > 200)
    return { ok: false, message: 'entries must be a list of at most 200 items' };
  const entries: PronunciationEntry[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of input.entries()) {
    const e = raw as Record<string, unknown>;
    if (!e || typeof e !== 'object' || Array.isArray(e))
      return { ok: false, message: `entry ${i + 1} must be an object` };
    const extra = Object.keys(e).filter(
      (k) => !['term', 'say', 'ipa', 'kind', 'caseSensitive', 'note'].includes(k),
    );
    if (extra.length) return { ok: false, message: `entry ${i + 1}: unknown field ${extra[0]}` };
    const term = typeof e.term === 'string' ? e.term.trim().replace(/\s+/g, ' ') : '';
    const say = typeof e.say === 'string' ? e.say.trim().replace(/\s+/g, ' ') : '';
    if (!term || term.length > 60 || /[\u0000-\u001f[\]()/]/.test(term))
      return { ok: false, message: `entry ${i + 1}: term must be 1–60 plain characters` };
    if (!say || say.length > 120 || /[\u0000-\u001f[\]<>]/.test(say))
      return { ok: false, message: `entry ${i + 1}: say must be 1–120 plain characters` };
    if (
      e.ipa !== undefined &&
      (typeof e.ipa !== 'string' || e.ipa.length > 120 || /[/[\]()]/.test(e.ipa))
    )
      return { ok: false, message: `entry ${i + 1}: ipa must be up to 120 characters` };
    if (!pronunciationKinds.includes(e.kind as PronunciationKind))
      return { ok: false, message: `entry ${i + 1}: unknown kind` };
    if (e.caseSensitive !== undefined && typeof e.caseSensitive !== 'boolean')
      return { ok: false, message: `entry ${i + 1}: caseSensitive must be true or false` };
    if (e.note !== undefined && (typeof e.note !== 'string' || e.note.length > 200))
      return { ok: false, message: `entry ${i + 1}: note must be up to 200 characters` };
    if (seen.has(term.toLowerCase()))
      return { ok: false, message: `entry ${i + 1}: duplicate term ${term}` };
    seen.add(term.toLowerCase());
    entries.push({
      term,
      say,
      kind: e.kind as PronunciationKind,
      ...(typeof e.ipa === 'string' && e.ipa.trim() ? { ipa: e.ipa.trim() } : {}),
      ...(e.caseSensitive === true ? { caseSensitive: true } : {}),
      ...(typeof e.note === 'string' && e.note.trim() ? { note: e.note.trim() } : {}),
    });
  }
  return { ok: true, entries };
}
