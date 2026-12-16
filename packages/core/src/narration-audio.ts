/**
 * Roadmap 126: section-wise narration. A take (AudioJob) speaks every narration segment of an
 * approved script version with one voice setting. Each segment's audio is stored under a key
 * of everything that changes the sound (provider, model, voice, language, pace, delivery and
 * the spoken text after the pronunciation rules); a later take reuses every segment whose key
 * already exists, so editing one scene regenerates only that scene's changed segments.
 */
import { applyPronunciations, type PronunciationEntry } from './pronunciation.js';
import type { ScriptDocumentV1 } from './script-model.js';
import { canonicalJson } from './topic-snapshot.js';
import type { PreviewSettings } from './voice-preview.js';

export const NARRATION_AUDIO_VERSION = 'narration-audio-126-v1';
/**
 * Segments one run step speaks at most. One per request (139, DEC-174): a request stays well
 * under the ~100 s a proxy in front (e.g. a Cloudflare tunnel) allows, and progress shows
 * after every segment.
 */
export const NARRATION_STEP_SEGMENTS = 1;

export type NarrationSegmentPlan = {
  sectionId: string;
  segmentId: string;
  /** Position in the whole script (0-based), the order of the final narration. */
  index: number;
  text: string;
  spokenText: string;
  cacheInput: string;
};

export function narrationCacheInput(
  provider: { id: string; model: string },
  settings: Omit<PreviewSettings, 'presetId'>,
  spokenText: string,
) {
  return canonicalJson({
    v: NARRATION_AUDIO_VERSION,
    provider: provider.id,
    model: provider.model,
    voice: settings.voiceId,
    language: settings.language,
    speed: Number(settings.speed.toFixed(2)),
    style: settings.style,
    text: spokenText,
  });
}

/** Every segment of the script in narration order, as the voice will receive it. */
export function planNarration(
  doc: ScriptDocumentV1,
  provider: { id: string; model: string },
  settings: Omit<PreviewSettings, 'presetId'>,
  entries: PronunciationEntry[],
): NarrationSegmentPlan[] {
  const plan: NarrationSegmentPlan[] = [];
  for (const section of doc.sections) {
    for (const segment of section.segments) {
      const spokenText = applyPronunciations(segment.text, entries, provider.id).spokenText;
      plan.push({
        sectionId: section.id,
        segmentId: segment.id,
        index: plan.length,
        text: segment.text,
        spokenText,
        cacheInput: narrationCacheInput(provider, settings, spokenText),
      });
    }
  }
  return plan;
}

export type TakeProgress = {
  total: number;
  reused: number;
  generated: number;
  pending: number;
  failed: number;
};

/** Sections whose narration differs between two plans (by spoken text, not by audio). */
export function changedSections(
  before: Pick<NarrationSegmentPlan, 'sectionId' | 'cacheInput'>[],
  after: Pick<NarrationSegmentPlan, 'sectionId' | 'cacheInput'>[],
) {
  const keys = (p: typeof before) => {
    const m = new Map<string, string[]>();
    for (const s of p) m.set(s.sectionId, [...(m.get(s.sectionId) ?? []), s.cacheInput]);
    return m;
  };
  const a = keys(before);
  const b = keys(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter(
    (id) => canonicalJson(a.get(id) ?? []) !== canonicalJson(b.get(id) ?? []),
  );
}
