/**
 * Roadmap 127: audio QA for narration. Pure analysis of PCM16 mono audio: integrated loudness
 * (ITU-R BS.1770, K-weighting with absolute and relative gate), true-ish peak, clipping,
 * clicks, long silences and sample-rate consistency. Each segment gets the gain that brings
 * it to the narration target without exceeding the peak ceiling; anything the renderer must
 * not use is an `issue`, things to listen to are `warning`s.
 */
export const AUDIO_QA_VERSION = 'audio-qa-127-v1';

export const AUDIO_QA_LIMITS = {
  /** Narration target (spoken-word streaming, YouTube normalises to about -14). */
  targetLufs: -16,
  /** Peak ceiling after gain, dBFS. */
  peakCeilingDb: -1,
  /** Outside this range a segment is too quiet or too loud to fix with gain alone. */
  minLufs: -30,
  maxLufs: -8,
  /** Deviation from the take's median loudness that needs listening. */
  maxDeviationLu: 4,
  /** Samples at or above this |value| count as clipped. */
  clipLevel: 32_700,
  /** Consecutive clipped samples that make a clip event. */
  clipRun: 3,
  /** Silence: 10 ms RMS below this level, dBFS. */
  silenceDb: -50,
  /** Pause inside a segment longer than this is an issue (s). */
  maxInnerPause: 1.5,
  /** Leading or trailing silence longer than this is a warning (s). */
  maxEdgeSilence: 1.0,
  /** Click: a sample jump larger than this share of full scale against a quiet neighbourhood. */
  clickJump: 0.35,
  /**
   * …and this many times larger than the typical sample-to-sample change around it (139,
   * DEC-175). Fricatives and plosives of real speech jump steeply but stay near their own
   * level; a click stands far out of its surroundings.
   */
  clickContrast: 8,
  /** Spoken pace outside this range (words per second at speed 1) is a warning. */
  minWordsPerSecond: 1.2,
  maxWordsPerSecond: 4.2,
} as const;

export type AudioFinding = {
  severity: 'issue' | 'warning';
  code:
    | 'empty'
    | 'too_quiet'
    | 'too_loud'
    | 'loudness_outlier'
    | 'clipping'
    | 'clicks'
    | 'long_pause'
    | 'edge_silence'
    | 'sample_rate_mismatch'
    | 'pace';
  message: string;
  /** Seconds into the segment, where it applies. */
  at?: number;
};

export type SegmentAnalysis = {
  durationSeconds: number;
  sampleRate: number;
  integratedLufs: number | null;
  peakDb: number;
  clippedEvents: number;
  clicks: number;
  longestInnerPause: number;
  leadingSilence: number;
  trailingSilence: number;
};

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** K-weighting filter coefficients for any sample rate (libebur128 design). */
export function kWeighting(fs: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const highPass = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [shelf, highPass];
}

function filter(x: Float64Array, f: Biquad) {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = f.b0 * x[i]! + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1;
    x1 = x[i]!;
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Integrated loudness in LUFS (mono), or null when everything is below the absolute gate. */
export function integratedLoudness(samples: Int16Array, fs: number): number | null {
  const x = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) x[i] = samples[i]! / 32768;
  const [shelf, hp] = kWeighting(fs);
  const y = filter(filter(x, shelf), hp);
  const block = Math.round(0.4 * fs);
  const step = Math.round(0.1 * fs);
  const powers: number[] = [];
  if (y.length < block) {
    if (!y.length) return null;
    let s = 0;
    for (const v of y) s += v * v;
    powers.push(s / y.length);
  } else {
    for (let start = 0; start + block <= y.length; start += step) {
      let s = 0;
      for (let i = start; i < start + block; i++) s += y[i]! * y[i]!;
      powers.push(s / block);
    }
  }
  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const abs = powers.filter((p) => p > 0 && lufs(p) > -70);
  if (!abs.length) return null;
  const relGate = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const rel = abs.filter((p) => lufs(p) > relGate);
  return lufs(rel.reduce((a, b) => a + b, 0) / rel.length);
}

const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function analyseSegment(samples: Int16Array, sampleRate: number): SegmentAnalysis {
  const L = AUDIO_QA_LIMITS;
  let peak = 0;
  let clippedEvents = 0;
  let run = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peak) peak = a;
    if (a >= L.clipLevel) {
      run++;
      if (run === L.clipRun) clippedEvents++;
    } else run = 0;
  }
  // 10 ms RMS windows for silence and click context.
  const win = Math.max(1, Math.round(sampleRate / 100));
  const rmsDb: number[] = [];
  for (let s = 0; s < samples.length; s += win) {
    let sum = 0;
    const end = Math.min(samples.length, s + win);
    for (let i = s; i < end; i++) sum += (samples[i]! / 32768) ** 2;
    rmsDb.push(db(Math.sqrt(sum / Math.max(1, end - s))));
  }
  const quiet = rmsDb.map((v) => v < L.silenceDb);
  const lead = quiet.findIndex((q) => !q);
  const leadingSilence = (lead === -1 ? quiet.length : lead) * (win / sampleRate);
  const tailIdx = [...quiet].reverse().findIndex((q) => !q);
  const trailingSilence = (tailIdx === -1 ? quiet.length : tailIdx) * (win / sampleRate);
  let longest = 0;
  let current = 0;
  const first = lead === -1 ? quiet.length : lead;
  const last = tailIdx === -1 ? -1 : quiet.length - 1 - tailIdx;
  for (let i = first; i <= last; i++) {
    if (quiet[i]) current++;
    else {
      longest = Math.max(longest, current);
      current = 0;
    }
  }
  const longestInnerPause = longest * (win / sampleRate);
  // Clicks: a jump much larger than the surrounding signal (speech changes smoothly at 24 kHz).
  let clicks = 0;
  const jump = L.clickJump * 32768;
  // RMS of the sample-to-sample change per 10 ms window: how steep the signal is anyway.
  const diffRms: number[] = [];
  for (let s = 0; s < samples.length; s += win) {
    let sum = 0;
    const end = Math.min(samples.length, s + win);
    for (let i = Math.max(1, s); i < end; i++) sum += (samples[i]! - samples[i - 1]!) ** 2;
    diffRms.push(Math.sqrt(sum / Math.max(1, end - s)));
  }
  for (let i = 1; i < samples.length; i++) {
    const d = Math.abs(samples[i]! - samples[i - 1]!);
    if (d > jump) {
      const w = Math.floor(i / win);
      const around = Math.max(rmsDb[w - 1] ?? -Infinity, rmsDb[w + 1] ?? -Infinity);
      const steep = Math.max(diffRms[w - 1] ?? 0, diffRms[w + 1] ?? 0);
      if (around < -20 && d > L.clickContrast * steep) {
        clicks++;
        i += win;
      }
    }
  }
  return {
    durationSeconds: samples.length / sampleRate,
    sampleRate,
    integratedLufs: integratedLoudness(samples, sampleRate),
    peakDb: db(peak / 32768),
    clippedEvents,
    clicks,
    longestInnerPause,
    leadingSilence,
    trailingSilence,
  };
}

export type SegmentQa = {
  segmentId: string;
  analysis: SegmentAnalysis;
  /** Gain the renderer applies (dB), limited by the peak ceiling. */
  gainDb: number;
  findings: AudioFinding[];
};

export type AudioQaReport = {
  version: typeof AUDIO_QA_VERSION;
  targetLufs: number;
  medianLufs: number | null;
  sampleRate: number | null;
  segments: SegmentQa[];
  summary: { issues: number; warnings: number; flaggedSegments: string[] };
  /**
   * Segments whose clicks a person listened to and found clean (139, DEC-175). The click
   * detector is a heuristic; for these segments its finding is a warning, not a problem.
   * Bound to the audio: a regenerated segment has to be checked again.
   */
  clicksConfirmed?: { segmentId: string; audioId: string }[];
};

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** Builds the take report: per-segment findings and normalisation gain. */
export function audioQaReport(
  segments: {
    segmentId: string;
    samples: Int16Array;
    sampleRate: number;
    words: number;
    speed: number;
  }[],
  options: { clicksConfirmed?: ReadonlySet<string> } = {},
): AudioQaReport {
  const L = AUDIO_QA_LIMITS;
  const analysed = segments.map((s) => ({ ...s, a: analyseSegment(s.samples, s.sampleRate) }));
  const levels = analysed
    .map((s) => s.a.integratedLufs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const median = levels.length ? levels[Math.floor((levels.length - 1) / 2)]! : null;
  const rates = new Map<number, number>();
  for (const s of analysed) rates.set(s.sampleRate, (rates.get(s.sampleRate) ?? 0) + 1);
  const mainRate = [...rates.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const out: SegmentQa[] = analysed.map((s) => {
    const a = s.a;
    const f: AudioFinding[] = [];
    if (a.integratedLufs === null)
      f.push({ severity: 'issue', code: 'empty', message: 'The segment is silent.' });
    else {
      if (a.integratedLufs < L.minLufs)
        f.push({
          severity: 'issue',
          code: 'too_quiet',
          message: `Loudness ${a.integratedLufs.toFixed(1)} LUFS is below ${L.minLufs} LUFS.`,
        });
      if (a.integratedLufs > L.maxLufs)
        f.push({
          severity: 'issue',
          code: 'too_loud',
          message: `Loudness ${a.integratedLufs.toFixed(1)} LUFS is above ${L.maxLufs} LUFS.`,
        });
      if (median !== null && Math.abs(a.integratedLufs - median) > L.maxDeviationLu)
        f.push({
          severity: 'warning',
          code: 'loudness_outlier',
          message: `Loudness differs by ${Math.abs(a.integratedLufs - median).toFixed(1)} LU from the rest of the take.`,
        });
    }
    if (a.clippedEvents)
      f.push({
        severity: 'issue',
        code: 'clipping',
        message: `${a.clippedEvents} clipped passage${a.clippedEvents === 1 ? '' : 's'}.`,
      });
    if (a.clicks) {
      const confirmed = options.clicksConfirmed?.has(s.segmentId) ?? false;
      f.push({
        severity: a.clicks > 2 && !confirmed ? 'issue' : 'warning',
        code: 'clicks',
        message:
          `${a.clicks} click${a.clicks === 1 ? '' : 's'} or dropout${a.clicks === 1 ? '' : 's'}.` +
          (confirmed ? ' Listened to and confirmed as clean.' : ''),
      });
    }
    if (a.longestInnerPause > L.maxInnerPause)
      f.push({
        severity: 'issue',
        code: 'long_pause',
        message: `A pause of ${a.longestInnerPause.toFixed(1)} s inside the segment.`,
      });
    if (
      Math.max(a.leadingSilence, a.trailingSilence) > L.maxEdgeSilence &&
      a.integratedLufs !== null
    )
      f.push({
        severity: 'warning',
        code: 'edge_silence',
        message: `Silence of ${Math.max(a.leadingSilence, a.trailingSilence).toFixed(1)} s at the start or end.`,
      });
    if (mainRate !== null && s.sampleRate !== mainRate)
      f.push({
        severity: 'issue',
        code: 'sample_rate_mismatch',
        message: `Sample rate ${s.sampleRate} Hz differs from the take (${mainRate} Hz).`,
      });
    const spoken = a.durationSeconds - a.leadingSilence - a.trailingSilence;
    const wps = spoken > 0 ? (s.words / spoken) * (1 / Math.max(s.speed, 0.5)) : 0;
    if (
      a.integratedLufs !== null &&
      s.words >= 4 &&
      (wps < L.minWordsPerSecond || wps > L.maxWordsPerSecond)
    )
      f.push({
        severity: 'warning',
        code: 'pace',
        message: `Pace of ${wps.toFixed(1)} words per second is unusual; the audio may miss or add words.`,
      });
    const gain =
      a.integratedLufs === null
        ? 0
        : Math.min(L.targetLufs - a.integratedLufs, L.peakCeilingDb - a.peakDb);
    return {
      segmentId: s.segmentId,
      analysis: {
        ...a,
        integratedLufs: a.integratedLufs === null ? null : round(a.integratedLufs),
        peakDb: Number.isFinite(a.peakDb) ? round(a.peakDb) : -120,
        longestInnerPause: round(a.longestInnerPause),
        leadingSilence: round(a.leadingSilence),
        trailingSilence: round(a.trailingSilence),
        durationSeconds: round(a.durationSeconds, 3),
      },
      gainDb: round(gain),
      findings: f,
    };
  });
  const issues = out.reduce(
    (n, s) => n + s.findings.filter((f) => f.severity === 'issue').length,
    0,
  );
  const warnings = out.reduce(
    (n, s) => n + s.findings.filter((f) => f.severity === 'warning').length,
    0,
  );
  return {
    version: AUDIO_QA_VERSION,
    targetLufs: L.targetLufs,
    medianLufs: median === null ? null : round(median),
    sampleRate: mainRate,
    segments: out,
    summary: {
      issues,
      warnings,
      flaggedSegments: out
        .filter((s) => s.findings.some((f) => f.severity === 'issue'))
        .map((s) => s.segmentId),
    },
  };
}
