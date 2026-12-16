/**
 * Roadmap 128: word and segment timestamps for a narration take, the scene timeline that
 * follows them, and subtitles (WebVTT/SRT) with a readability check.
 *
 * Neither TTS provider returns word timestamps, so the words are aligned separately against
 * the audio: speech and pauses are found in 10 ms energy frames, the script's punctuation
 * breaks are matched to the detected pauses (monotonic, nearest in time), and the words of
 * each phrase between two anchors are spread over the voiced time by syllable weight. The
 * result is deterministic for the same audio and text, so it is derived on demand from the
 * stored (append-only) take audio instead of being stored separately.
 */

export const NARRATION_TIMING_VERSION = 'narration-timing-128-v1';

/** How the renderer assembles a take: silence before, between and after the segments (s). */
export const NARRATION_ASSEMBLY = {
  leadIn: 0.12,
  segmentGap: 0.28,
  sectionGap: 0.6,
  tail: 0.35,
} as const;

export const SUBTITLE_LIMITS = {
  /** Characters per line and lines per cue (common broadcast guidance). */
  lineChars: 42,
  lines: 2,
  minSeconds: 1,
  maxSeconds: 7,
  /** Reading speed in characters per second: above warnCps is hard, above maxCps too fast. */
  warnCps: 17,
  maxCps: 20,
  /** Gap kept between two cues when a cue is extended (s). */
  minGap: 0.08,
} as const;

const FRAME = 0.01;
const MIN_PAUSE = 0.12;

export type TimedWord = { text: string; start: number; end: number };
export type Pause = { start: number; end: number };

export type SegmentAlignment = {
  method: 'energy-pauses-syllables';
  /** Punctuation breaks in the text, and how many of them were matched to a pause. */
  breaks: number;
  anchored: number;
  pauses: number;
  speechStart: number;
  speechEnd: number;
  words: TimedWord[];
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Spoken weight of a word: a fixed part, vowel groups (numbers by digits, a few symbols count
 * double) and letters. The blend keeps the error low whether speech length follows syllables
 * or letters (see the 128 tests and docs/voice/timing.md).
 */
export function wordWeight(word: string) {
  const digits = (word.match(/\d/g) ?? []).length;
  const symbols = (word.match(/[%°&+=@]/g) ?? []).length * 2;
  const vowels = (word.replace(/\d/g, '').match(/[aeiouyäöüàáâãåæèéêëìíîïòóôõøùúûýœ]+/gi) ?? [])
    .length;
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  return 1 + 0.5 * Math.max(1, vowels + digits + symbols) + 0.3 * letters;
}

/** 'sentence' or 'clause' when the word ends a sentence or clause, else null. */
export function breakAfter(word: string): 'sentence' | 'clause' | null {
  if (/[.!?…]["'’”)\]]*$/.test(word)) return 'sentence';
  if (/[,;:—–]["'’”)\]]*$/.test(word) || /^[—–-]$/.test(word)) return 'clause';
  return null;
}

/** Speech span and inner pauses (≥ 120 ms) from 10 ms energy frames. */
export function detectSpeech(samples: Int16Array, sampleRate: number) {
  const win = Math.max(1, Math.round(sampleRate * FRAME));
  const frames: number[] = [];
  for (let s = 0; s < samples.length; s += win) {
    let sum = 0;
    const end = Math.min(samples.length, s + win);
    for (let i = s; i < end; i++) sum += (samples[i]! / 32768) ** 2;
    const rms = Math.sqrt(sum / Math.max(1, end - s));
    frames.push(rms > 0 ? 20 * Math.log10(rms) : -Infinity);
  }
  const loudest = frames.reduce((a, b) => Math.max(a, b), -Infinity);
  const duration = samples.length / sampleRate;
  if (!Number.isFinite(loudest) || loudest < -60)
    return { speechStart: 0, speechEnd: duration, pauses: [] as Pause[], silent: true, duration };
  const threshold = Math.max(-50, loudest - 30);
  const voiced = frames.map((v) => v >= threshold);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);
  const pauses: Pause[] = [];
  let runStart = -1;
  for (let i = first; i <= last; i++) {
    if (!voiced[i]) {
      if (runStart < 0) runStart = i;
    } else if (runStart >= 0) {
      if ((i - runStart) * FRAME >= MIN_PAUSE)
        pauses.push({ start: r3(runStart * FRAME), end: r3(i * FRAME) });
      runStart = -1;
    }
  }
  return {
    speechStart: r3(first * FRAME),
    speechEnd: r3(Math.min(duration, (last + 1) * FRAME)),
    pauses,
    silent: false,
    duration,
  };
}

/** Maps voiced time (silence removed) inside [from, to] to real time, skipping the gaps. */
function voicedClock(from: number, to: number, gaps: Pause[]) {
  const inside = gaps.filter((g) => g.start > from && g.end < to);
  const voicedTotal = to - from - inside.reduce((a, g) => a + (g.end - g.start), 0);
  return {
    voicedTotal,
    at(v: number, edge: 'start' | 'end') {
      let t = from;
      let left = v;
      for (const g of inside) {
        const run = g.start - t;
        if (left < run || (edge === 'end' && left === run)) return t + left;
        left -= run;
        t = g.end;
      }
      return Math.min(to, t + left);
    },
  };
}

/** Aligns the words of one segment's text to its audio. Times are relative to the segment. */
export function alignSegment(
  text: string,
  samples: Int16Array,
  sampleRate: number,
): SegmentAlignment {
  const tokens = text.split(/\s+/).filter(Boolean);
  const speech = detectSpeech(samples, sampleRate);
  const weights = tokens.map(wordWeight);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(FRAME, speech.speechEnd - speech.speechStart);
  // Expected time of each break (after word i), proportional to the weight spoken so far.
  const breaks: { word: number; kind: 'sentence' | 'clause'; expected: number }[] = [];
  let acc = 0;
  for (let i = 0; i < tokens.length - 1; i++) {
    acc += weights[i]!;
    const kind = breakAfter(tokens[i]!);
    if (kind) breaks.push({ word: i, kind, expected: speech.speechStart + (acc / total) * span });
  }
  // Monotonic matching of breaks to pauses (dynamic programming, nearest in time).
  const P = speech.pauses;
  const B = breaks.length;
  const skipBreak = (b: (typeof breaks)[number]) => (b.kind === 'sentence' ? 0.2 : 0.1);
  const skipPause = (p: Pause) => 0.04 + Math.min(0.2, (p.end - p.start) / 4);
  const cost: number[][] = Array.from({ length: B + 1 }, () =>
    new Array<number>(P.length + 1).fill(Infinity),
  );
  const move: number[][] = Array.from({ length: B + 1 }, () =>
    new Array<number>(P.length + 1).fill(0),
  );
  cost[0]![0] = 0;
  for (let b = 0; b <= B; b++) {
    for (let p = 0; p <= P.length; p++) {
      const here = cost[b]![p]!;
      if (!Number.isFinite(here)) continue;
      if (b < B && here + skipBreak(breaks[b]!) < cost[b + 1]![p]!) {
        cost[b + 1]![p] = here + skipBreak(breaks[b]!);
        move[b + 1]![p] = 1;
      }
      if (p < P.length && here + skipPause(P[p]!) < cost[b]![p + 1]!) {
        cost[b]![p + 1] = here + skipPause(P[p]!);
        move[b]![p + 1] = 2;
      }
      if (b < B && p < P.length) {
        const mid = (P[p]!.start + P[p]!.end) / 2;
        const d = Math.abs(mid - breaks[b]!.expected) / span;
        if (d <= 0.25 && here + d < cost[b + 1]![p + 1]!) {
          cost[b + 1]![p + 1] = here + d;
          move[b + 1]![p + 1] = 3;
        }
      }
    }
  }
  const anchors: { word: number; pause: Pause }[] = [];
  for (let b = B, p = P.length; b > 0 || p > 0;) {
    const m = move[b]![p]!;
    if (m === 3) anchors.unshift({ word: breaks[b - 1]!.word, pause: P[p - 1]! });
    if (m === 1 || m === 3) b--;
    if (m === 2 || m === 3) p--;
    if (m === 0) break;
  }
  const used = new Set(anchors.map((a) => a.pause));
  const loose = P.filter((p) => !used.has(p));
  // Spread each phrase's words over its voiced time by weight.
  const words: TimedWord[] = [];
  let from = speech.speechStart;
  let firstWord = 0;
  const phrases = [...anchors, { word: tokens.length - 1, pause: null }];
  for (const a of phrases) {
    const to = a.pause ? a.pause.start : speech.speechEnd;
    const clock = voicedClock(from, to, loose);
    const slice = weights.slice(firstWord, a.word + 1);
    const sum = slice.reduce((x, y) => x + y, 0) || 1;
    let v = 0;
    for (let i = 0; i < slice.length; i++) {
      const start = clock.at((v / sum) * clock.voicedTotal, 'start');
      v += slice[i]!;
      const end = clock.at((v / sum) * clock.voicedTotal, 'end');
      words.push({ text: tokens[firstWord + i]!, start: r3(start), end: r3(Math.max(start, end)) });
    }
    firstWord = a.word + 1;
    from = a.pause ? a.pause.end : to;
  }
  return {
    method: 'energy-pauses-syllables',
    breaks: B,
    anchored: anchors.length,
    pauses: P.length,
    speechStart: speech.speechStart,
    speechEnd: speech.speechEnd,
    words,
  };
}

export type TimedSegment = {
  sectionId: string;
  segmentId: string;
  text: string;
  start: number;
  end: number;
  speechStart: number;
  speechEnd: number;
  alignment: { method: string; breaks: number; anchored: number; pauses: number };
  words: TimedWord[];
};

export type TimedSection = { sectionId: string; start: number; end: number; segments: number };

export type NarrationTiming = {
  version: typeof NARRATION_TIMING_VERSION;
  takeId: string;
  scriptVersion: number;
  sampleRate: number | null;
  durationSeconds: number;
  assembly: typeof NARRATION_ASSEMBLY;
  sections: TimedSection[];
  segments: TimedSegment[];
};

export type TimingInput = {
  sectionId: string;
  segmentId: string;
  text: string;
  samples: Int16Array;
  sampleRate: number;
};

/** Places every segment on the take's timeline and aligns its words (absolute seconds). */
export function buildNarrationTiming(
  take: { takeId: string; scriptVersion: number },
  segments: TimingInput[],
): NarrationTiming {
  const A = NARRATION_ASSEMBLY;
  let t = A.leadIn;
  const timed: TimedSegment[] = [];
  segments.forEach((s, i) => {
    if (i > 0) t += segments[i - 1]!.sectionId === s.sectionId ? A.segmentGap : A.sectionGap;
    const duration = s.samples.length / s.sampleRate;
    const a = alignSegment(s.text, s.samples, s.sampleRate);
    timed.push({
      sectionId: s.sectionId,
      segmentId: s.segmentId,
      text: s.text,
      start: r3(t),
      end: r3(t + duration),
      speechStart: r3(t + a.speechStart),
      speechEnd: r3(t + a.speechEnd),
      alignment: { method: a.method, breaks: a.breaks, anchored: a.anchored, pauses: a.pauses },
      words: a.words.map((w) => ({ text: w.text, start: r3(t + w.start), end: r3(t + w.end) })),
    });
    t += duration;
  });
  const sections: TimedSection[] = [];
  for (const s of timed) {
    const last = sections.at(-1);
    if (last && last.sectionId === s.sectionId) {
      last.end = s.end;
      last.segments++;
    } else sections.push({ sectionId: s.sectionId, start: s.start, end: s.end, segments: 1 });
  }
  const rates = [...new Set(segments.map((s) => s.sampleRate))];
  return {
    version: NARRATION_TIMING_VERSION,
    takeId: take.takeId,
    scriptVersion: take.scriptVersion,
    sampleRate: rates.length === 1 ? rates[0]! : null,
    durationSeconds: r3(timed.length ? t + A.tail : 0),
    assembly: A,
    sections,
    segments: timed,
  };
}

/** The assembled take audio (mono PCM16) exactly as the timeline places it. */
export function assembleNarration(timing: NarrationTiming, segments: TimingInput[]) {
  if (timing.sampleRate === null) throw new Error('segments differ in sample rate');
  const rate = timing.sampleRate;
  const out = new Int16Array(Math.round(timing.durationSeconds * rate));
  timing.segments.forEach((s, i) => {
    const offset = Math.round(s.start * rate);
    const src = segments[i]!.samples;
    out.set(src.subarray(0, Math.max(0, Math.min(src.length, out.length - offset))), offset);
  });
  return out;
}

export type SubtitleCue = {
  index: number;
  sectionId: string;
  segmentId: string;
  start: number;
  end: number;
  lines: string[];
  text: string;
};

/** Splits a cue's text into at most two balanced lines at a word boundary. */
export function cueLines(text: string, lineChars: number = SUBTITLE_LIMITS.lineChars) {
  if (text.length <= lineChars) return [text];
  const words = text.split(' ');
  let best: string[] = [text];
  let score = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    // Prefer balanced lines that fit, and a break after punctuation.
    const s =
      Math.max(a.length, b.length) +
      (Math.max(a.length, b.length) > lineChars ? 1000 : 0) -
      (breakAfter(words[i - 1]!) ? 6 : 0);
    if (s < score) {
      score = s;
      best = [a, b];
    }
  }
  return best;
}

/** Groups the aligned words into subtitle cues; cues stay inside one segment. */
export function subtitleCues(timing: NarrationTiming): SubtitleCue[] {
  const L = SUBTITLE_LIMITS;
  const max = L.lineChars * L.lines;
  const cues: Omit<SubtitleCue, 'index' | 'lines'>[] = [];
  for (const seg of timing.segments) {
    let current: TimedWord[] = [];
    const flush = () => {
      if (!current.length) return;
      cues.push({
        sectionId: seg.sectionId,
        segmentId: seg.segmentId,
        start: current[0]!.start,
        end: current.at(-1)!.end,
        text: current.map((w) => w.text).join(' '),
      });
      current = [];
    };
    seg.words.forEach((w, i) => {
      const next = seg.words[i + 1];
      current.push(w);
      const text = current.map((x) => x.text).join(' ');
      const kind = breakAfter(w.text);
      // Too long once the next word would not fit two lines of lineChars (not only the total
      // length: a balanced break is not always possible, 139/DEC-176).
      const nextLong =
        next &&
        ((text + ' ' + next.text).length > max ||
          cueLines(text + ' ' + next.text).some((l) => l.length > L.lineChars));
      const nextTooLate = next && next.end - current[0]!.start > L.maxSeconds;
      if (!next || kind === 'sentence' || nextLong || nextTooLate) flush();
      else if (kind === 'clause' && text.length >= L.lineChars) flush();
    });
  }
  // A cue that cannot get enough reading time before the next one (e.g. the short end of a
  // sentence) joins a neighbour of the same segment when both still fit (139, DEC-176).
  const fits = (text: string, start: number, end: number) =>
    text.length <= max &&
    !cueLines(text).some((l) => l.length > L.lineChars) &&
    end - start <= L.maxSeconds;
  const room = (i: number) => {
    const c = cues[i]!;
    const next = cues[i + 1];
    return (
      Math.min(next ? next.start - L.minGap : timing.durationSeconds, c.start + L.maxSeconds) -
      c.start
    );
  };
  const cramped = (i: number) => {
    const c = cues[i]!;
    const r = room(i);
    return r < L.minSeconds || c.text.length / r > L.maxCps;
  };
  for (let i = 0; i < cues.length;) {
    if (!cramped(i)) {
      i++;
      continue;
    }
    const c = cues[i]!;
    const next = cues[i + 1];
    const prev = cues[i - 1];
    if (
      next &&
      next.segmentId === c.segmentId &&
      fits(c.text + ' ' + next.text, c.start, next.end)
    ) {
      cues.splice(i, 2, { ...c, end: next.end, text: c.text + ' ' + next.text });
      continue;
    }
    if (
      prev &&
      prev.segmentId === c.segmentId &&
      fits(prev.text + ' ' + c.text, prev.start, c.end)
    ) {
      cues.splice(i - 1, 2, { ...prev, end: c.end, text: prev.text + ' ' + c.text });
      i = Math.max(0, i - 1);
      continue;
    }
    i++;
  }
  // Give short or dense cues more time, never overlapping the next cue or the take's end.
  return cues.map((c, i) => {
    const next = cues[i + 1];
    const limit = Math.min(
      next ? next.start - L.minGap : timing.durationSeconds,
      c.start + L.maxSeconds,
    );
    const wanted = c.start + Math.max(L.minSeconds, c.text.length / L.warnCps);
    const end = r3(Math.max(c.end, Math.min(wanted, limit)));
    return { index: i + 1, ...c, end, lines: cueLines(c.text) };
  });
}

export type SubtitleFinding = {
  severity: 'issue' | 'warning';
  code:
    | 'reading_speed'
    | 'too_short'
    | 'too_long'
    | 'line_too_long'
    | 'too_many_lines'
    | 'overlap'
    | 'weak_alignment';
  message: string;
  cue?: number;
  segmentId?: string;
};

/** Readability check of the cues and the alignment they rest on. */
export function subtitleQa(timing: NarrationTiming, cues: SubtitleCue[]) {
  const L = SUBTITLE_LIMITS;
  const findings: SubtitleFinding[] = [];
  cues.forEach((c, i) => {
    const d = c.end - c.start;
    const cps = c.text.length / Math.max(0.01, d);
    if (cps > L.maxCps)
      findings.push({
        severity: 'issue',
        code: 'reading_speed',
        cue: c.index,
        message: `Cue ${c.index} needs ${cps.toFixed(1)} characters per second (max ${L.maxCps}).`,
      });
    else if (cps > L.warnCps)
      findings.push({
        severity: 'warning',
        code: 'reading_speed',
        cue: c.index,
        message: `Cue ${c.index} reads fast: ${cps.toFixed(1)} characters per second.`,
      });
    if (d < L.minSeconds)
      findings.push({
        severity: 'warning',
        code: 'too_short',
        cue: c.index,
        message: `Cue ${c.index} is on screen for only ${d.toFixed(2)} s.`,
      });
    if (d > L.maxSeconds)
      findings.push({
        severity: 'warning',
        code: 'too_long',
        cue: c.index,
        message: `Cue ${c.index} stays for ${d.toFixed(1)} s.`,
      });
    if (c.lines.length > L.lines)
      findings.push({
        severity: 'issue',
        code: 'too_many_lines',
        cue: c.index,
        message: `Cue ${c.index} has ${c.lines.length} lines.`,
      });
    if (c.lines.some((l) => l.length > L.lineChars))
      findings.push({
        severity: 'issue',
        code: 'line_too_long',
        cue: c.index,
        message: `Cue ${c.index} has a line over ${L.lineChars} characters.`,
      });
    const next = cues[i + 1];
    if (next && next.start < c.end)
      findings.push({
        severity: 'issue',
        code: 'overlap',
        cue: c.index,
        message: `Cue ${c.index} overlaps cue ${next.index}.`,
      });
  });
  for (const s of timing.segments)
    if (s.alignment.breaks > 0 && s.alignment.anchored / s.alignment.breaks < 0.5)
      findings.push({
        severity: 'warning',
        code: 'weak_alignment',
        segmentId: s.segmentId,
        message: `Segment ${s.segmentId}: only ${s.alignment.anchored} of ${s.alignment.breaks} pauses found; word times are estimated. Listen before approving.`,
      });
  return {
    findings,
    summary: {
      cues: cues.length,
      issues: findings.filter((f) => f.severity === 'issue').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
    },
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function stamp(seconds: number, sep: '.' | ',') {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

export function toWebVtt(cues: SubtitleCue[]) {
  const esc = (l: string) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return (
    'WEBVTT\n\n' +
    cues
      .map(
        (c) =>
          `${c.index}\n${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.lines.map(esc).join('\n')}\n`,
      )
      .join('\n')
  );
}

export function toSrt(cues: SubtitleCue[]) {
  return cues
    .map(
      (c) =>
        `${c.index}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.lines.map((l) => l.replace(/-->/g, '->')).join('\n')}\n`,
    )
    .join('\n');
}
