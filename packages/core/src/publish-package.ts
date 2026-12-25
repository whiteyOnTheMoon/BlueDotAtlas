/**
 * Roadmap 141 (DEC-188): the publish package of a finished film — title, description, tags,
 * chapters, sources, media credits and an optional affiliate block — prepared for a YouTube
 * upload. Built deterministically from what the film really contains (approved script, the
 * scene plan of the rendered job, the reviewed facts of its research snapshot and the cleared
 * media rights); nothing is invented. The editor can change every text before approving it.
 * Pure: the caller gathers the facts.
 */

export const PUBLISH_PACKAGE_VERSION = 'publish-package-141-v1';

/** YouTube limits (Data API v3, videos.insert snippet). */
export const YOUTUBE_LIMITS = {
  titleChars: 100,
  descriptionBytes: 5000,
  tagsChars: 500,
  tagChars: 100,
  minChapters: 3,
  minChapterSeconds: 10,
} as const;

export type PackageScene = {
  sectionId: string;
  start: number | null;
  end: number | null;
  assetIds: string[];
};

export type PackageMedia = {
  id: string;
  title: string;
  provider: string;
  originUrl: string;
  creator: string | null;
  credit: string | null;
  licenseName: string | null;
  licenseUrl: string | null;
};

export type PackageSource = { publisher: string; url: string; claimIds: string[] };

export type PackageInput = {
  title: string;
  /** Script sections in order (title = chapter name) and the narration per section. */
  sections: { id: string; title: string; texts: string[] }[];
  /** Claims the script cites (sourceRefs). */
  citedClaimIds: string[];
  scenes: PackageScene[];
  durationSeconds: number;
  sources: PackageSource[];
  media: PackageMedia[];
  topic: { places: string[]; categoryLabel: string | null; event?: string | null };
  /** Date line of the research ("Data as of …"), if known. */
  dataAsOf: string | null;
};

export type Chapter = { start: number; title: string };

export type PublishPackageDraft = {
  title: string;
  summary: string;
  chapters: Chapter[];
  sources: { publisher: string; url: string }[];
  credits: { title: string; line: string; url: string }[];
  tags: string[];
  affiliate: string;
};

const clip = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
/** YouTube refuses angle brackets in title, description and tags. */
const clean = (text: string) => text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/**
 * Chapters: one per script section at its first scene's start; the first at 0:00. Chapters
 * shorter than 10 s are merged into the previous one. YouTube shows chapters only from three on.
 */
export function chaptersFor(
  sections: PackageInput['sections'],
  scenes: readonly PackageScene[],
  durationSeconds: number,
): Chapter[] {
  const starts: Chapter[] = [];
  for (const section of sections) {
    const first = scenes.find((s) => s.sectionId === section.id && s.start !== null);
    if (first) starts.push({ start: Math.floor(first.start!), title: clean(section.title) });
  }
  starts.sort((a, b) => a.start - b.start);
  if (starts[0]) starts[0] = { ...starts[0], start: 0 };
  const merged: Chapter[] = [];
  for (const c of starts) {
    const prev = merged[merged.length - 1];
    if (prev && c.start - prev.start < YOUTUBE_LIMITS.minChapterSeconds) continue;
    merged.push(c);
  }
  const last = merged[merged.length - 1];
  if (last && durationSeconds - last.start < YOUTUBE_LIMITS.minChapterSeconds && merged.length > 1)
    merged.pop();
  return merged;
}

const STOP = new Set(
  'the a an and or of in on at to for with from by is are was were be how why what when where who this that its it as after before over into new'.split(
    ' ',
  ),
);

/** Tags: topic places, category, event and the title's words; ≤ 500 characters in all. */
export function tagsFor(input: Pick<PackageInput, 'title' | 'topic'>): string[] {
  const words = clean(input.title)
    .split(/[^\p{L}\p{N}'-]+/u)
    .filter((w) => w.length > 2 && !STOP.has(w.toLowerCase()));
  const candidates = [
    ...input.topic.places,
    input.topic.event ?? '',
    input.topic.categoryLabel ?? '',
    clean(input.title),
    ...words,
    'BlueDotAtlas',
    'documentary',
    'earth science',
  ];
  const seen = new Set<string>();
  const tags: string[] = [];
  let total = 0;
  for (const raw of candidates) {
    const tag = clip(clean(raw), YOUTUBE_LIMITS.tagChars);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    // YouTube counts a tag with a space as if it were quoted (+2).
    const cost = tag.length + (tag.includes(' ') ? 2 : 0) + (tags.length ? 1 : 0);
    if (total + cost > YOUTUBE_LIMITS.tagsChars) continue;
    seen.add(key);
    tags.push(tag);
    total += cost;
  }
  return tags;
}

/** The first sentences of the opening section: what the film is about, in its own words. */
function summaryFor(sections: PackageInput['sections']) {
  const text = sections
    .flatMap((s) => s.texts)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > 420) break;
    out += s;
  }
  return clean(out || clip(text, 420));
}

export function buildPublishPackage(input: PackageInput): PublishPackageDraft {
  const cited = new Set(input.citedClaimIds);
  const sources = input.sources
    .filter((s) => s.claimIds.some((c) => cited.has(c)))
    .filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i)
    .map((s) => ({ publisher: clean(s.publisher), url: s.url }))
    .slice(0, 15);
  const used = new Set(input.scenes.flatMap((s) => s.assetIds));
  const credits = input.media
    .filter((m) => used.has(m.id))
    .map((m) => {
      const who = m.credit ?? m.creator ?? m.provider;
      const license = m.licenseName ? ` · ${m.licenseName}` : '';
      return {
        title: clip(clean(m.title), 90),
        line: clip(clean(`${who}${license}`), 140),
        url: m.originUrl,
      };
    })
    .slice(0, 20);
  return {
    title: clip(clean(input.title), YOUTUBE_LIMITS.titleChars),
    summary: summaryFor(input.sections.slice(0, 1)),
    chapters: chaptersFor(input.sections, input.scenes, input.durationSeconds),
    sources,
    credits,
    tags: tagsFor(input),
    affiliate: '',
  };
}

/** The description as YouTube shows it: summary, chapters, sources, credits, affiliate block. */
export function composeDescription(
  p: Pick<PublishPackageDraft, 'summary' | 'chapters' | 'sources' | 'credits' | 'affiliate'>,
  dataAsOf: string | null = null,
) {
  const parts: string[] = [p.summary.trim()];
  if (dataAsOf) parts.push(`Data as of ${dataAsOf}.`);
  if (p.chapters.length >= YOUTUBE_LIMITS.minChapters)
    parts.push(['Chapters', ...p.chapters.map((c) => `${clock(c.start)} ${c.title}`)].join('\n'));
  if (p.sources.length)
    parts.push(['Sources', ...p.sources.map((s) => `• ${s.publisher}: ${s.url}`)].join('\n'));
  if (p.credits.length)
    parts.push(
      ['Footage and images', ...p.credits.map((c) => `• ${c.title} — ${c.line} (${c.url})`)].join(
        '\n',
      ),
    );
  if (p.affiliate.trim()) parts.push(p.affiliate.trim());
  parts.push('Made with BlueDotAtlas — The Planet Has a Story.');
  return parts.filter(Boolean).join('\n\n').replace(/[<>]/g, '');
}

/** UTF-8 byte length without platform APIs (core runs in Node and the browser). */
export function utf8Length(text: string) {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

export type PackageIssue = { field: 'title' | 'description' | 'tags'; message: string };

/** Hard limits only: YouTube would refuse these. Everything else is the editor's call. */
export function packageIssues(p: { title: string; description: string; tags: string[] }) {
  const issues: PackageIssue[] = [];
  if (!p.title.trim()) issues.push({ field: 'title', message: 'The title is empty.' });
  if (p.title.length > YOUTUBE_LIMITS.titleChars)
    issues.push({ field: 'title', message: `The title is longer than 100 characters.` });
  if (/[<>]/.test(p.title + p.description + p.tags.join('')))
    issues.push({ field: 'description', message: 'YouTube does not allow < or >.' });
  if (utf8Length(p.description) > YOUTUBE_LIMITS.descriptionBytes)
    issues.push({ field: 'description', message: 'The description is longer than 5000 bytes.' });
  const tagChars = p.tags.reduce(
    (n, t, i) => n + t.length + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0),
    0,
  );
  if (tagChars > YOUTUBE_LIMITS.tagsChars)
    issues.push({ field: 'tags', message: 'The tags are longer than 500 characters in all.' });
  if (p.tags.some((t) => t.length > YOUTUBE_LIMITS.tagChars))
    issues.push({ field: 'tags', message: 'A tag is longer than 100 characters.' });
  return issues;
}
