#!/usr/bin/env python3
"""Roadmap 063: original ambient music bed for the private demo film (DEC-070/071: free).

Entirely synthesized from code (no samples, no third-party material), so it is
BlueDotAtlas's own work without licence questions. Deterministic: same arguments,
same bytes. Slow evolving pad chords (detuned harmonics, swept low-pass, chorus),
a soft sub bass and a long synthetic reverb; optional gentle pulse for tense passages.

Rendered block by block (one 8 s chord at a time) with filter and reverb state
carried across blocks: bounded memory for films of any length and no clicks at
block boundaries. Two passes: the first finds the peak, the second writes the
normalized PCM16 stream.

Usage: python3 scripts/generate-music-063.py OUT.wav SECONDS [--mood calm|tense]
"""

import sys
import wave

import numpy as np
from scipy.signal import fftconvolve, lfilter

RATE = 48_000
# A natural minor progression, one chord per 8 s (i - VI - III - VII).
CHORDS = [
    [57, 60, 64, 69],   # A minor (A3 C4 E4 A4)
    [53, 57, 60, 65],   # F major
    [48, 55, 60, 64],   # C major
    [55, 59, 62, 67],   # G major
]
BLOCK = 8 * RATE            # one chord per block
OVERLAP = int(2.5 * RATE)   # chords ring into the next block
SWEEP_STEP = RATE // 4      # filter cutoff updated every 0.25 s (state carried)
PEAK_TARGET = 0.5           # headroom; ducking happens in the film mix


def midi_hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def envelope(n: int, attack: float, release: float) -> np.ndarray:
    a, r = int(attack * RATE), int(release * RATE)
    env = np.ones(n, dtype=np.float32)
    env[:a] = np.linspace(0, 1, a, dtype=np.float32) ** 2
    env[n - r:] *= np.linspace(1, 0, r, dtype=np.float32) ** 2
    return env


def lowpass_coeffs(cutoff: float):
    a = float(np.exp(-2 * np.pi * cutoff / RATE))
    return [1 - a], [1, -a]


def make_ir(seconds: float, rng: np.random.Generator) -> np.ndarray:
    n = int(seconds * RATE)
    ir = rng.standard_normal(n) * np.exp(-np.linspace(0, 6.5, n))
    b, a = lowpass_coeffs(3500)
    ir = lfilter(b, a, ir)
    return (ir / np.sqrt(np.sum(ir ** 2))).astype(np.float32)


def chord_segment(k: int, rng: np.random.Generator):
    """Stereo dry signal of chord k: BLOCK + OVERLAP samples."""
    length = BLOCK + OVERLAP
    t = np.arange(length, dtype=np.float64) / RATE
    chord = CHORDS[k % len(CHORDS)]
    env = envelope(length, 2.5, 2.5)
    left = np.zeros(length, dtype=np.float32)
    right = np.zeros(length, dtype=np.float32)
    for i, m in enumerate(chord):
        voice = np.zeros(length)
        for detune in (-0.12, 0.0, 0.11):
            f = midi_hz(m) * 2 ** (detune / 12)
            phase = rng.uniform(0, 2 * np.pi)
            for h, amp in ((1, 1.0), (2, 0.35), (3, 0.18), (4, 0.08)):
                voice += amp * np.sin(2 * np.pi * f * h * t + phase * h)
        voice = (voice / 4.5).astype(np.float32) * env
        pan = 0.35 + 0.3 * (i / (len(chord) - 1))
        left += voice * (1 - pan)
        right += voice * pan
    bass = (np.sin(2 * np.pi * midi_hz(chord[0] - 12) * t) * 0.45).astype(np.float32) * env
    return left + bass, right + bass


def stream(seconds: float, mood: str, sink) -> float:
    """Generate the bed block by block; calls sink(stereo float32 block). Returns the peak."""
    rng = np.random.default_rng(63)
    ir_l, ir_r = make_ir(4.0, rng), make_ir(4.2, rng)
    n = int(round(seconds * RATE))  # exact film length (frames / 30 s)
    carry_dry = [np.zeros(OVERLAP, np.float32), np.zeros(OVERLAP, np.float32)]
    carry_wet = [np.zeros(ir_l.size - 1, np.float32), np.zeros(ir_r.size - 1, np.float32)]
    zi = [np.zeros(1), np.zeros(1)]
    peak = 0.0
    fade_in, fade_out = 3 * RATE, 4 * RATE
    for k, start in enumerate(range(0, n, BLOCK)):
        size = min(BLOCK, n - start)
        seg = chord_segment(k, rng)
        out = []
        for c in (0, 1):
            dry = seg[c][:BLOCK].copy()
            dry[:OVERLAP] += carry_dry[c]
            carry_dry[c] = seg[c][BLOCK:].copy()
            # Swept low-pass, filter state carried from block to block.
            filtered = np.empty(BLOCK, np.float32)
            for s0 in range(0, BLOCK, SWEEP_STEP):
                tt = (start + s0) / RATE
                b, a = lowpass_coeffs(900 + 500 * (0.5 + 0.5 * np.sin(2 * np.pi * tt / 37)))
                y, zi[c] = lfilter(b, a, dry[s0:s0 + SWEEP_STEP], zi=zi[c])
                filtered[s0:s0 + SWEEP_STEP] = y
            if mood == "tense":
                tt = (start + np.arange(BLOCK)) / RATE
                filtered += ((0.5 + 0.5 * np.sin(2 * np.pi * 1.1 * tt)) ** 6 * np.sin(2 * np.pi * midi_hz(45) * tt) * 0.25).astype(np.float32)
            wet = fftconvolve(filtered, ir_l if c == 0 else ir_r).astype(np.float32)
            wet[:carry_wet[c].size] += carry_wet[c]
            carry_wet[c] = wet[BLOCK:].copy()
            out.append(0.55 * filtered + 0.8 * wet[:BLOCK])
        block = np.stack(out, axis=1)[:size]
        idx = start + np.arange(size)
        gain = np.ones(size, np.float32)
        gain = np.minimum(gain, np.clip(idx / fade_in, 0, 1) ** 2)
        gain = np.minimum(gain, np.clip((n - idx) / fade_out, 0, 1) ** 2)
        block *= gain[:, None]
        peak = max(peak, float(np.max(np.abs(block))))
        sink(block)
    return peak


def render(seconds: float, mood: str = "calm") -> np.ndarray:
    """Whole bed in memory (short samples only)."""
    parts = []
    peak = stream(seconds, mood, parts.append)
    return np.concatenate(parts) / peak * PEAK_TARGET


def write_wav(path: str, seconds: float, mood: str = "calm") -> None:
    peak = stream(seconds, mood, lambda block: None)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        stream(seconds, mood, lambda block: w.writeframes(
            np.asarray(np.round(block / peak * PEAK_TARGET * 32767), dtype="<i2").tobytes()))


def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit("usage: generate-music-063.py OUT.wav SECONDS [--mood calm|tense]")
    mood = sys.argv[sys.argv.index("--mood") + 1] if "--mood" in sys.argv else "calm"
    write_wav(sys.argv[1], float(sys.argv[2]), mood)
    print(f"063 MUSIC: {sys.argv[2]} s, mood {mood} -> {sys.argv[1]}")


if __name__ == "__main__":
    main()
