// Roadmap 128: alignment, scene timeline and subtitles follow the spoken text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  alignSegment,
  assembleNarration,
  breakAfter,
  buildNarrationTiming,
  cueLines,
  detectSpeech,
  NARRATION_ASSEMBLY,
  subtitleCues,
  subtitleQa,
  SUBTITLE_LIMITS,
  toSrt,
  toWebVtt,
} from '../dist/narration-timing.js';

const fs = 24000;
/**
 * Synthetic speech: each word is a tone burst whose length follows its syllables, with a short
 * gap between words and real pauses at commas and full stops. Returns the samples and the true
 * word times so the alignment can be measured.
 */
function speak(text, { rate = fs, perWeight = 0.16, lead = 0.1, tail = 0.15 } = {}) {
  const words = text.split(/\s+/).filter(Boolean);
  const truth = [];
  let t = lead;
  for (const w of words) {
    // Independent of the aligner's weights: length by syllables and letters, plus jitter.
    const syl = (w.match(/[aeiouy]+/gi) ?? []).length || 1;
    const d = (perWeight / 0.16) * (0.05 + 0.1 * syl + 0.025 * w.length + 0.02 * (w.length % 3));
    truth.push({ text: w, start: t, end: t + d });
    t += d;
    const k = breakAfter(w);
    t += k === 'sentence' ? 0.45 : k === 'clause' ? 0.25 : 0.03;
  }
  const total = t + tail;
  const s = new Int16Array(Math.round(total * rate));
  for (const w of truth)
    for (let i = Math.round(w.start * rate); i < Math.round(w.end * rate); i++) {
      const x = i / rate;
      const env = Math.min(1, (x - w.start) / 0.01, (w.end - x) / 0.01);
      s[i] = Math.round(
        6000 * env * Math.sin(2 * Math.PI * (160 + 30 * Math.sin(2 * Math.PI * 4 * x)) * x),
      );
    }
  return { samples: s, truth, duration: total };
}

test('128: speech span and pauses come from the audio', () => {
  const { samples, truth } = speak('Storms grow over warm water, and they weaken over land.');
  const d = detectSpeech(samples, fs);
  assert.ok(Math.abs(d.speechStart - truth[0].start) < 0.02);
  assert.ok(Math.abs(d.speechEnd - truth.at(-1).end) < 0.02);
  assert.equal(d.pauses.length, 1, 'only the comma pause is long enough');
  const silent = detectSpeech(new Int16Array(fs), fs);
  assert.equal(silent.silent, true);
});

test('128: word times follow the spoken words (anchored at punctuation pauses)', () => {
  const text =
    'Hurricanes draw their energy from warm ocean water. When the sea is warmer than twenty-six degrees, evaporation feeds the storm, and the winds grow stronger.';
  const { samples, truth } = speak(text);
  const a = alignSegment(text, samples, fs);
  assert.equal(a.words.length, truth.length);
  assert.equal(a.breaks, 3);
  assert.equal(a.anchored, 3, 'every punctuation break found its pause');
  let worst = 0;
  a.words.forEach((w, i) => {
    assert.equal(w.text, truth[i].text);
    assert.ok(w.end >= w.start);
    if (i) assert.ok(w.start >= a.words[i - 1].start, 'monotonic');
    worst = Math.max(worst, Math.abs(w.start - truth[i].start));
  });
  assert.ok(worst < 0.25, `word starts within 250 ms (worst ${worst.toFixed(3)} s)`);
  // Words after a pause begin after that pause, not inside it.
  const after = a.words.findIndex((w) => w.text === 'When');
  assert.ok(a.words[after].start >= truth[after].start - 0.02);
});

test('128: an unmatched pause (breath) is skipped, not filled with words', () => {
  const text = 'The eye is calm and clear while the eyewall carries the strongest winds of all';
  const { samples, truth } = speak(text);
  // Insert a 0.3 s breath after "clear" without punctuation.
  const at = Math.round(truth[4].end * fs) + 10;
  const gap = new Int16Array(Math.round(0.3 * fs));
  const withBreath = new Int16Array(samples.length + gap.length);
  withBreath.set(samples.subarray(0, at));
  withBreath.set(gap, at);
  withBreath.set(samples.subarray(at), at + gap.length);
  const a = alignSegment(text, withBreath, fs);
  const breathStart = at / fs;
  const breathEnd = breathStart + 0.3 + 0.03;
  for (const w of a.words)
    assert.ok(
      !(w.start > breathStart + 0.02 && w.end < breathEnd - 0.02),
      `${w.text} not inside breath`,
    );
});

test('128: timeline places segments with the assembly gaps and groups sections', () => {
  const parts = [
    ['s1', 'g1', 'Warm water fuels the storm.'],
    ['s1', 'g2', 'Wind shear can tear it apart.'],
    ['s2', 'g3', 'Satellites follow every step.'],
  ].map(([sectionId, segmentId, text]) => ({
    sectionId,
    segmentId,
    text,
    ...speak(text),
    sampleRate: fs,
  }));
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 3 }, parts);
  const A = NARRATION_ASSEMBLY;
  const [a, b, c] = timing.segments;
  assert.equal(a.start, A.leadIn);
  assert.ok(Math.abs(b.start - (a.end + A.segmentGap)) < 0.002);
  assert.ok(Math.abs(c.start - (b.end + A.sectionGap)) < 0.002);
  assert.ok(Math.abs(timing.durationSeconds - (c.end + A.tail)) < 0.002);
  assert.deepEqual(
    timing.sections.map((s) => [s.sectionId, s.segments]),
    [
      ['s1', 2],
      ['s2', 1],
    ],
  );
  assert.equal(timing.sections[0].start, a.start);
  assert.equal(timing.sections[0].end, b.end);
  assert.ok(c.words[0].start >= c.start && c.words.at(-1).end <= c.end + 0.001);
  // Assembled audio puts each segment where the timeline says.
  const pcm = assembleNarration(timing, parts);
  assert.equal(pcm.length, Math.round(timing.durationSeconds * fs));
  const firstLoud = pcm.findIndex((v) => Math.abs(v) > 100) / fs;
  assert.ok(Math.abs(firstLoud - a.speechStart) < 0.02);
  const mixed = buildNarrationTiming({ takeId: 't', scriptVersion: 3 }, [
    parts[0],
    { ...parts[1], sampleRate: 48000 },
  ]);
  assert.equal(mixed.sampleRate, null);
  assert.throws(() => assembleNarration(mixed, parts));
});

test('128: subtitle cues stay readable and follow sentence ends', () => {
  const text =
    'Tropical cyclones are among the most powerful weather systems on Earth. They form over warm oceans, where moist air rises, cools and condenses into towering clouds. Once the winds reach one hundred and nineteen kilometres per hour, forecasters call the storm a hurricane.';
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 1 }, [
    { sectionId: 's1', segmentId: 'g1', text, ...speak(text), sampleRate: fs },
  ]);
  const cues = subtitleCues(timing);
  assert.ok(cues.length >= 3);
  assert.equal(cues.map((c) => c.text).join(' '), text, 'no word lost or reordered');
  for (const c of cues) {
    assert.ok(c.lines.length <= SUBTITLE_LIMITS.lines);
    for (const l of c.lines) assert.ok(l.length <= SUBTITLE_LIMITS.lineChars, l);
    assert.ok(c.end > c.start);
  }
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].end);
  assert.ok(cues[0].text.endsWith('Earth.'), 'first cue ends at the sentence');
  const qa = subtitleQa(timing, cues);
  assert.equal(qa.summary.issues, 0, JSON.stringify(qa.findings));
});

test('128: fast speech and overlong lines are flagged', () => {
  const text = 'Pressure falls fast and the storm deepens quickly tonight.';
  const fast = speak(text, { perWeight: 0.05 });
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 1 }, [
    { sectionId: 's1', segmentId: 'g1', text, ...fast, sampleRate: fs },
    { sectionId: 's2', segmentId: 'g2', text, ...speak(text), sampleRate: fs },
  ]);
  const cues = subtitleCues(timing);
  // The first cue cannot be extended past the next cue: it reads too fast.
  const qa = subtitleQa(timing, cues);
  assert.ok(qa.findings.some((f) => f.code === 'reading_speed' && f.cue === 1));
  const broken = subtitleQa(timing, [{ ...cues[0], lines: ['x'.repeat(50)] }]);
  assert.ok(broken.findings.some((f) => f.code === 'line_too_long' && f.severity === 'issue'));
  const overlap = subtitleQa(timing, [cues[0], { ...cues[1], start: cues[0].end - 0.5 }]);
  assert.ok(overlap.findings.some((f) => f.code === 'overlap'));
});

test('128: weak alignment is reported when pauses are missing', () => {
  const text = 'One, two, three, four.';
  // Constant tone without pauses: nothing to anchor on.
  const s = new Int16Array(fs * 2);
  for (let i = 0; i < s.length; i++)
    s[i] = Math.round(5000 * Math.sin((2 * Math.PI * 200 * i) / fs));
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 1 }, [
    { sectionId: 's', segmentId: 'g', text, samples: s, sampleRate: fs },
  ]);
  assert.equal(timing.segments[0].alignment.anchored, 0);
  assert.equal(timing.segments[0].words.length, 4);
  const qa = subtitleQa(timing, subtitleCues(timing));
  assert.ok(qa.findings.some((f) => f.code === 'weak_alignment'));
});

test('128: WebVTT and SRT formats', () => {
  const cues = [
    {
      index: 1,
      sectionId: 's',
      segmentId: 'g',
      start: 0.12,
      end: 2.5,
      lines: ['Heat & <wind>', 'rise -->'],
      text: '',
    },
    {
      index: 2,
      sectionId: 's',
      segmentId: 'g',
      start: 3725.004,
      end: 3727,
      lines: ['Late'],
      text: '',
    },
  ];
  const vtt = toWebVtt(cues);
  assert.ok(
    vtt.startsWith(
      'WEBVTT\n\n1\n00:00:00.120 --> 00:00:02.500\nHeat &amp; &lt;wind&gt;\nrise --&gt;\n',
    ),
  );
  assert.match(vtt, /\n2\n01:02:05\.004 --> 01:02:07\.000\nLate\n$/);
  const srt = toSrt(cues);
  assert.ok(srt.startsWith('1\n00:00:00,120 --> 00:00:02,500\nHeat & <wind>\nrise ->\n'));
  assert.deepEqual(cueLines('short'), ['short']);
  const two = cueLines('Storms form over warm tropical oceans, where moist air rises and cools');
  assert.equal(two.length, 2);
  assert.ok(two[0].endsWith('oceans,'), 'prefers a break after punctuation');
});

test('139 (DEC-176): real script sentences give no subtitle problems', () => {
  const texts = [
    "Drought across the Rio Grande basin caused New Mexico's largest reservoir to drop to its lowest level in decades.",
    'The GRACE satellite mission operated from 2002 to 2017, and GRACE-FO has collected data since 2018.',
    'Weekly, the U.S. Drought Monitor incorporates GRACE-based groundwater and soil moisture data to help map drought intensity.',
    'The modeling system operates with grid cells measuring roughly 14 kilometers by 11 kilometers.',
    'Matthew Rodell noted that the Four Corners states were struck by major rainstorms in late October and early November.',
    'These consecutive storms, consisting of the remnants of Hurricane Trudy and an atmospheric river, resulted in severe flood damage.',
    "Benjamin Zaitchik stated that the maps depict the model's estimate of how much rainfall from September, October and November filtered deeper than two meters into the soil.",
    'Understanding regional water balance depends on connecting satellite observations with detailed models of subsurface infiltration. Together, these tools track how landscape moisture shifts through periods of deep drought and intense rain.',
  ];
  const segments = texts.map((text, i) => ({
    sectionId: 's' + i,
    segmentId: 'g' + i,
    text,
    ...speak(text, { perWeight: 0.13 }),
    sampleRate: fs,
  }));
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 1 }, segments);
  const cues = subtitleCues(timing);
  assert.equal(cues.map((c) => c.text).join(' '), texts.join(' '), 'no word lost or reordered');
  for (const c of cues)
    for (const l of c.lines) assert.ok(l.length <= SUBTITLE_LIMITS.lineChars, l);
  const qa = subtitleQa(timing, cues);
  assert.equal(qa.summary.issues, 0, JSON.stringify(qa.findings));
});

test('139 (DEC-176): lines that cannot be balanced start a new cue', () => {
  // 80 characters, but no break gives two lines of at most 42.
  const text = 'Hydrometeorological reanalysis interpolation uncertainty characterisation methods.';
  const timing = buildNarrationTiming({ takeId: 't', scriptVersion: 1 }, [
    { sectionId: 's1', segmentId: 'g1', text, ...speak(text), sampleRate: fs },
  ]);
  const cues = subtitleCues(timing);
  for (const c of cues)
    for (const l of c.lines) assert.ok(l.length <= SUBTITLE_LIMITS.lineChars, l);
});
