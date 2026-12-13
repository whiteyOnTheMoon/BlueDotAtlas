/**
 * Roadmap 124: Voice Studio preview. A short excerpt of the approved script is spoken with a
 * chosen preset, voice, language, pace and delivery; the result is cached under a key of
 * everything that changes the audio, so the same probe is never paid for twice.
 */
import { canonicalJson } from './topic-snapshot.js';
import type { ScriptDocumentV1 } from './script-model.js';

export const VOICE_PREVIEW_VERSION = 'voice-preview-124-v1';
export const PREVIEW_MAX_CHARS = 320;
export const PREVIEW_SPEED = { min: 0.8, max: 1.2, step: 0.05 } as const;
export const PREVIEW_STYLE_MAX = 240;

export type PreviewExcerpt = {
  text: string;
  sectionId: string;
  segmentIds: string[];
};

/**
 * The first sentences of the opening scene, at most `maxChars`, cut at a sentence end where
 * possible. A preview never speaks more than a short paragraph.
 */
export function previewExcerpt(
  doc: ScriptDocumentV1,
  maxChars: number = PREVIEW_MAX_CHARS,
): PreviewExcerpt | null {
  const section = doc.sections.find((s) => s.segments.some((g) => g.text.trim()));
  if (!section) return null;
  const parts: string[] = [];
  const segmentIds: string[] = [];
  for (const segment of section.segments) {
    const next = [...parts, segment.text.trim()].join(' ');
    if (parts.length && next.length > maxChars) break;
    parts.push(segment.text.trim());
    segmentIds.push(segment.id);
    if (next.length >= maxChars) break;
  }
  let text = parts.join(' ');
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    text = end > maxChars / 3 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
  }
  return { text, sectionId: section.id, segmentIds };
}

export type PreviewSettings = {
  presetId: string;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
};

/** Validates the editor's choice; returns the normalised settings or the field at fault. */
export function normalisePreviewSettings(
  input: Record<string, unknown>,
): { ok: true; settings: PreviewSettings } | { ok: false; field: string; message: string } {
  const id = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/;
  if (typeof input.presetId !== 'string' || !id.test(input.presetId))
    return { ok: false, field: 'presetId', message: 'presetId must be a preset id' };
  if (typeof input.voiceId !== 'string' || !id.test(input.voiceId))
    return { ok: false, field: 'voiceId', message: 'voiceId must be a voice id' };
  if (typeof input.language !== 'string' || !/^[a-z]{2}(-[A-Z]{2})?$/.test(input.language))
    return { ok: false, field: 'language', message: 'language must be a language tag' };
  const speed = input.speed;
  if (
    typeof speed !== 'number' ||
    !Number.isFinite(speed) ||
    speed < PREVIEW_SPEED.min - 1e-9 ||
    speed > PREVIEW_SPEED.max + 1e-9
  )
    return { ok: false, field: 'speed', message: 'speed must be between 0.8 and 1.2' };
  let style: string | null = null;
  if (input.style !== undefined && input.style !== null) {
    if (typeof input.style !== 'string' || input.style.length > PREVIEW_STYLE_MAX)
      return { ok: false, field: 'style', message: 'style must be text up to 240 characters' };
    style = input.style.trim().replace(/\s+/g, ' ') || null;
  }
  return {
    ok: true,
    settings: {
      presetId: input.presetId,
      voiceId: input.voiceId,
      language: input.language,
      speed: Number((Math.round(speed / PREVIEW_SPEED.step) * PREVIEW_SPEED.step).toFixed(2)),
      style,
    },
  };
}

/** Everything that changes the audio; its hash is the cache key. */
export function previewCacheInput(
  provider: { id: string; model: string },
  settings: PreviewSettings,
  text: string,
) {
  return canonicalJson({
    v: VOICE_PREVIEW_VERSION,
    provider: provider.id,
    model: provider.model,
    voice: settings.voiceId,
    language: settings.language,
    speed: Number(settings.speed.toFixed(2)),
    style: settings.style,
    text,
  });
}
