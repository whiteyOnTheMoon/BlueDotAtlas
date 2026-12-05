#!/usr/bin/env python3
"""Roadmap 063: original ambient music bed for the private demo film (DEC-070: free).

Entirely synthesized here from code (no samples, no third-party material), so it is
BlueDotAtlas's own work without licence questions. Deterministic: same arguments,
same bytes. Slow evolving pad chords (detuned harmonics, low-pass, chorus), a soft
sub bass and a long synthetic reverb; optional gentle pulse for tense passages.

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
CHORD_SECONDS = 8.0


def midi_hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def pad_voice(freq: float, n: int, rng: np.random.Generator) -> np.ndarray:
    t = np.arange(n) / RATE
    out = np.zeros(n)
    for detune in (-0.12, 0.0, 0.11):          # cents-level chorus
        f = freq * 2 ** (detune / 12)
        phase = rng.uniform(0, 2 * np.pi)
        for h, amp in ((1, 1.0), (2, 0.35), (3, 0.18), (4, 0.08)):
            out += amp * np.sin(2 * np.pi * f * h * t + phase * h)
    return out / 4.5


def envelope(n: int, attack: float, release: float) -> np.ndarray:
    a, r = int(attack * RATE), int(release * RATE)
    env = np.ones(n)
    env[:a] = np.linspace(0, 1, a) ** 2
    env[n - r:] *= np.linspace(1, 0, r) ** 2
    return env


def one_pole_lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    a = np.exp(-2 * np.pi * cutoff / RATE)
    return lfilter([1 - a], [1, -a], x)


def reverb(x: np.ndarray, seconds: float, rng: np.random.Generator) -> np.ndarray:
    n = int(seconds * RATE)
    ir = rng.standard_normal(n) * np.exp(-np.linspace(0, 6.5, n))
    ir = one_pole_lowpass(ir, 3500)
    ir /= np.sqrt(np.sum(ir ** 2))
    return fftconvolve(x, ir)[: x.size]


def render(seconds: float, mood: str = "calm") -> np.ndarray:
    rng = np.random.default_rng(63)
    n = int(seconds * RATE)
    left, right = np.zeros(n), np.zeros(n)
    step = int(CHORD_SECONDS * RATE)
    overlap = int(2.5 * RATE)
    for k, start in enumerate(range(0, n, step)):
        length = min(step + overlap, n - start)
        if length <= RATE:
            break
        chord = CHORDS[k % len(CHORDS)]
        env = envelope(length, 2.5, min(2.5, length / RATE / 2))
        for i, m in enumerate(chord):
            v = pad_voice(midi_hz(m), length, rng) * env
            pan = 0.35 + 0.3 * (i / (len(chord) - 1))
            left[start:start + length] += v * (1 - pan)
            right[start:start + length] += v * pan
        bass = np.sin(2 * np.pi * midi_hz(chord[0] - 12) * np.arange(length) / RATE) * env * 0.45
        left[start:start + length] += bass
        right[start:start + length] += bass
    # Slow filter movement keeps the bed alive without drawing attention.
    t = np.arange(n) / RATE
    sweep = 900 + 500 * (0.5 + 0.5 * np.sin(2 * np.pi * t / 37))
    blocks = RATE // 4
    for ch in (left, right):
        for b in range(0, n, blocks):
            ch[b:b + blocks] = one_pole_lowpass(ch[b:b + blocks], float(sweep[b]))
    if mood == "tense":
        pulse = (0.5 + 0.5 * np.sin(2 * np.pi * 1.1 * t)) ** 6 * np.sin(2 * np.pi * midi_hz(45) * t) * 0.25
        left += pulse
        right += pulse
    wet_l, wet_r = reverb(left, 4.0, rng), reverb(right, 4.2, rng)
    mix = np.stack([0.55 * left + 0.8 * wet_l, 0.55 * right + 0.8 * wet_r], axis=1)
    mix *= envelope(n, 3.0, 4.0)[:, None]
    return mix / np.max(np.abs(mix)) * 0.5   # leaves headroom; ducking happens in the film mix


def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit("usage: generate-music-063.py OUT.wav SECONDS [--mood calm|tense]")
    mood = sys.argv[sys.argv.index("--mood") + 1] if "--mood" in sys.argv else "calm"
    audio = render(float(sys.argv[2]), mood)
    pcm = np.asarray(np.round(audio * 32767), dtype="<i2")
    with wave.open(sys.argv[1], "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())
    print(f"063 MUSIC: {sys.argv[2]} s, mood {mood} -> {sys.argv[1]}")


if __name__ == "__main__":
    main()
