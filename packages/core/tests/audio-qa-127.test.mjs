// Roadmap 127: audio QA – loudness reference, gain, and every defect is flagged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyseSegment, audioQaReport, integratedLoudness } from '../dist/audio-qa.js';

const fs = 24000;
/** Speech-like test signal: bursts of a modulated tone with short gaps. */
function speech(seconds, { rmsDb = -20, rate = fs, gapAt = null, gapSeconds = 0 } = {}) {
  const s = new Int16Array(Math.round(seconds * rate));
  const amp = 32768 * 10 ** (rmsDb / 20) * Math.SQRT2;
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    const word = Math.floor(t / 0.35) % 2 === 0 || t % 0.35 < 0.25 ? 1 : 0.02;
    const gap = gapAt !== null && t >= gapAt && t < gapAt + gapSeconds ? 0 : 1;
    const env = Math.min(1, (t % 0.35) / 0.01, (0.35 - (t % 0.35)) / 0.01);
    s[i] = Math.round(amp * word * gap * env * Math.sin(2 * Math.PI * (180 + 40 * Math.sin(2 * Math.PI * 3 * t)) * t));
  }
  return s;
}
const seg = (id, samples, extra = {}) => ({ segmentId: id, samples, sampleRate: fs, words: 8, speed: 1, ...extra });
const codes = (r, id) => r.segments.find((s) => s.segmentId === id).findings.map((f) => f.code);

test('127: loudness follows BS.1770 (1 kHz sine at -23 dBFS RMS = -23 LUFS, mono)', () => {
  const s = new Int16Array(48000 * 5);
  const amp = 32768 * 10 ** (-23 / 20) * Math.SQRT2;
  for (let i = 0; i < s.length; i++) s[i] = Math.round(amp * Math.sin((2 * Math.PI * 1000 * i) / 48000));
  assert.ok(Math.abs(integratedLoudness(s, 48000) + 23) < 0.1);
  assert.equal(integratedLoudness(new Int16Array(48000), 48000), null, 'silence is below the gate');
});

test('127: a clean take has no problems and gets a gain to the target within the ceiling', () => {
  const r = audioQaReport([seg('a', speech(3)), seg('b', speech(3, { rmsDb: -22 }))]);
  assert.equal(r.summary.issues, 0, JSON.stringify(r.segments.map((s) => s.findings)));
  const a = r.segments[0];
  assert.ok(a.analysis.integratedLufs < -15 && a.analysis.integratedLufs > -25);
  assert.ok(a.gainDb <= -16 - a.analysis.integratedLufs + 0.01);
  assert.ok(a.analysis.peakDb + a.gainDb <= -1 + 0.01, 'peak stays under -1 dBFS');
});

test('127: acceptance – a defective segment is flagged as a problem', () => {
  const clipped = speech(3);
  for (let i = 30000; i < 30200; i++) clipped[i] = i % 2 ? 32767 : -32768;
  const click = speech(3, { gapAt: 1, gapSeconds: 0.4 });
  click[Math.round(1.2 * fs)] = 30000;
  const paused = speech(5, { gapAt: 1.5, gapSeconds: 2.2 });
  const quiet = speech(3, { rmsDb: -45 });
  const silent = new Int16Array(fs * 2);
  const other = speech(3, { rate: 22050 });
  const r = audioQaReport([
    seg('ok', speech(3)),
    seg('clipped', clipped),
    seg('click', click),
    seg('paused', paused),
    seg('quiet', quiet),
    seg('silent', silent),
    seg('rate', other, { sampleRate: 22050 }),
  ]);
  assert.deepEqual(codes(r, 'ok'), []);
  assert.ok(codes(r, 'clipped').includes('clipping'));
  assert.ok(codes(r, 'click').includes('clicks'));
  assert.ok(codes(r, 'paused').includes('long_pause'));
  assert.ok(codes(r, 'quiet').includes('too_quiet'));
  assert.ok(codes(r, 'silent').includes('empty'));
  assert.ok(codes(r, 'rate').includes('sample_rate_mismatch'));
  assert.deepEqual(r.summary.flaggedSegments, ['clipped', 'paused', 'quiet', 'silent', 'rate']);
  assert.equal(r.sampleRate, fs);
});

test('127: edge silence and pace are warnings, not problems', () => {
  const padded = new Int16Array(fs * 6);
  padded.set(speech(3), Math.round(1.5 * fs));
  const r = audioQaReport([seg('pad', padded), seg('fast', speech(2), { words: 20 })]);
  assert.ok(codes(r, 'pad').includes('edge_silence'));
  assert.ok(codes(r, 'fast').includes('pace'));
  assert.equal(r.summary.issues, 0);
  const a = analyseSegment(padded, fs);
  assert.ok(Math.abs(a.leadingSilence - 1.5) < 0.05);
});

test('139 (DEC-175): steep but ordinary speech sounds are no clicks; a real click still is', () => {
  // Hiss of a fricative between voiced parts: noise with steep sample-to-sample jumps.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const hiss = speech(3);
  // Spiky (Laplace) noise around -21 dBFS RMS, like real fricatives and plosives.
  for (let i = Math.round(1.0 * fs); i < Math.round(1.6 * fs); i++) {
    const u = Math.max(1e-9, (rnd() + 1) / 2);
    hiss[i] = Math.round(
      Math.max(-32768, Math.min(32767, 32768 * 0.06 * Math.sign(rnd()) * -Math.log(u))),
    );
  }
  const clicked = speech(3, { gapAt: 1, gapSeconds: 0.4 });
  clicked[Math.round(1.2 * fs)] = 30000;
  const r = audioQaReport([seg('hiss', hiss), seg('clicked', clicked)]);
  const hissA = r.segments.find((x) => x.segmentId === 'hiss').analysis;
  assert.equal(hissA.clicks, 0, 'hiss is not a click');
  assert.ok(codes(r, 'clicked').includes('clicks'));
});
