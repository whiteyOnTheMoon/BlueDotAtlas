#!/usr/bin/env python3
"""Roadmap 063: narration of the ~9-minute hurricane film (measured audio is the master timeline, 053).

Reads the owner-approved script (docs/film/hurricanes-9min-script-v1.md, section
"Sprechtext"), speaks every paragraph with the same pinned local Kokoro model and
voice as 042/V2 (bm_george, speed 0.9, no cloud service) and lays them out on one
48 kHz stereo PCM16 timeline:

  brand intro (75 f) | per chapter: lead (60 f), paragraphs separated by 36 f
  (1.2 s), then a 240 f (8 s) breathing shot without speech | tail (30 f) |
  brand outro (180 f)

Each sentence is spoken on its own (bounded memory for long paragraphs) and the
sentences of a paragraph are joined with 18 f (0.6 s) of silence (050 pause rule).

Writes film-063-narration.wav and film-063-narration-timing.json (paragraph and
chapter frames). Never publishes.

Usage: BDA_TTS_063_PRIVATE=TRUE python3 scripts/generate-tts-063.py OUTPUT_DIR
       (BDA_TTS_V2_MODEL_DIR selects the offline, pinned model as in generate-tts-v2.py)
"""

import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import wave

ROOT = Path(__file__).resolve().parent.parent
# Production variants: v1 = first 9-minute film (DEC-068); v2 = rework after review 1
# (DEC-070/071: script V2, voice af_heart, faster, pauses at most 3 s).
VARIANTS = {
    "v1": dict(script="docs/film/hurricanes-9min-script-v1.md", voice="bm_george", lang="en-gb", speed=0.9,
               intro=75, lead=60, gap=36, breath=240, tail=30, outro=180, sentence_gap=18, clause_gap=9),
    "v2": dict(script="docs/film/hurricanes-9min-script-v2.md", voice="af_heart", lang="en-us", speed=0.92,
               intro=75, lead=15, gap=30, breath=45, tail=30, outro=180, sentence_gap=12, clause_gap=6),
    # Optional upgrade (DEC-070): same script and layout as v2, voice from the Gemini cache
    # filled by scripts/fetch-tts-gemini-063.py; assembled offline like Kokoro.
    "v2g": dict(script="docs/film/hurricanes-9min-script-v2.md", voice="gemini", lang="en-us", speed=1.0,
                intro=75, lead=15, gap=30, breath=45, tail=30, outro=180, sentence_gap=12, clause_gap=6,
                provider="gemini"),
}
VARIANT = os.environ.get("BDA_TTS_063_VARIANT", "v1")
if VARIANT not in VARIANTS:
    raise SystemExit("063 TTS GATE: unknown BDA_TTS_063_VARIANT " + VARIANT)
CFG = VARIANTS[VARIANT]
SCRIPT = ROOT / CFG["script"]
FPS = 30
RATE = 48_000
SPF = RATE // FPS  # 1600 samples per frame
VOICE, LANG, SPEED = CFG["voice"], CFG["lang"], CFG["speed"]
INTRO, LEAD, GAP, BREATH, TAIL, OUTRO = (CFG[k] for k in ("intro", "lead", "gap", "breath", "tail", "outro"))
SENTENCE_GAP = CFG["sentence_gap"]  # frames between sentences inside a paragraph


def fail(message: str) -> None:
    raise RuntimeError("063 TTS GATE: " + message)


def parse_script(text: str) -> list:
    """Chapters with their paragraphs, exactly as approved in the Markdown script."""
    start, end = text.index("## Sprechtext"), text.index("## Aussagen")
    chapters = []
    for block in re.split(r"\n### ", text[start:end])[1:]:
        lines = block.split("\n")
        title = re.sub(r"\s*\(≈[^)]*\)\s*$", "", lines[0]).strip()
        paragraphs = [line.strip() for line in lines[1:] if line.strip()]
        if not paragraphs:
            fail("empty chapter " + title)
        for p in paragraphs:
            if not 3 <= len(p) <= 400 or any(c in p for c in "<>\r"):
                fail("unsafe paragraph: " + p[:40])
        chapters.append({"title": title, "paragraphs": paragraphs})
    if len(chapters) != 7:
        fail("expected 7 chapters")
    return chapters


def sentences(paragraph: str) -> list:
    """Split after . ? ! followed by a space; keeps abbreviations-free script text intact."""
    parts = [s.strip() for s in re.split(r"(?<=[.?!])\s+", paragraph) if s.strip()]
    if not parts:
        fail("no sentence in paragraph: " + paragraph[:40])
    return parts


MAX_WORDS = 24     # longer sentences are spoken in two parts (bounded ONNX memory)
CLAUSE_GAP = CFG["clause_gap"]  # frames at that natural break


def clauses(sentence: str) -> list:
    """Split a long sentence once at the strong break nearest its middle (colon/dash, else comma)."""
    words = sentence.split()
    if len(words) <= MAX_WORDS:
        return [sentence]
    mid = len(sentence) / 2
    # Prefer strong breaks (colon, dash); fall back to commas.
    cuts = [m.end() for m in re.finditer(r": | — ", sentence)] or [m.end() for m in re.finditer(r", ", sentence)]
    if not cuts:
        return [sentence]
    cut = min(cuts, key=lambda c: abs(c - mid))
    return [sentence[:cut].rstrip(" —,").strip(), sentence[cut:].strip()]


def layout(chapters: list, lengths: list) -> dict:
    """Frame layout from measured paragraph lengths (pure; used by tests)."""
    t, k, out = INTRO, 0, []
    for ci, ch in enumerate(chapters):
        chapter = {"index": ci + 1, "title": ch["title"], "startFrame": t, "paragraphs": []}
        t += LEAD
        for pi, text in enumerate(ch["paragraphs"]):
            n = lengths[k]
            chapter["paragraphs"].append({"id": f"p{k:02d}", "text": text, "startFrame": t, "endFrame": t + n})
            t += n + (GAP if pi + 1 < len(ch["paragraphs"]) else 0)
            k += 1
        chapter["speechEndFrame"] = t
        t += GAP + BREATH
        chapter["endFrame"] = t
        out.append(chapter)
    total = t + TAIL + OUTRO
    return {"intro": INTRO, "chapters": out, "outroStartFrame": t + TAIL, "durationFrames": total}


def speak_chapter(ci: int, out_file: Path, model: Path, voices: Path) -> None:
    """Child process: speak one chapter, sentence by sentence, store PCM16 per paragraph."""
    import numpy as np
    from scipy.signal import resample_poly
    if CFG.get("provider") != "gemini":
        from kokoro_onnx import Kokoro

    chapters = parse_script(SCRIPT.read_text(encoding="utf-8"))
    gemini = CFG.get("provider") == "gemini"
    if gemini:
        spec = importlib.util.spec_from_file_location("gem063", ROOT / "scripts/fetch-tts-gemini-063.py")
        gem = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gem)
        cache = Path(os.environ.get("BDA_TTS_063_GEMINI_CACHE", "/gemini"))
    else:
        synth = Kokoro(str(model), str(voices))

    def synthesize(text: str):
        if not gemini:
            return synth.create(text, voice=VOICE, speed=SPEED, lang=LANG)
        key = gem.cache_key(text)
        pcm_file, meta_file = cache / f"{key}.pcm", cache / f"{key}.json"
        if not pcm_file.exists():
            fail("Gemini clip missing in cache (run fetch-tts-gemini-063.py --all): " + text[:40])
        meta = json.loads(meta_file.read_text())
        return np.frombuffer(pcm_file.read_bytes(), dtype="<i2").astype(np.float32) / 32768.0, int(meta["rate"])

    def speak(text: str):
        audio, rate = synthesize(text)
        mono = np.asarray(audio, dtype=np.float32).reshape(-1)
        if not np.isfinite(mono).all() or mono.size < int(rate * 0.3):
            fail("invalid synthesized sentence: " + text[:40])
        if rate != RATE:
            g = math.gcd(int(rate), RATE)
            mono = resample_poly(mono, RATE // g, int(rate) // g).astype(np.float32)
        loud = np.flatnonzero(np.abs(mono) > 0.004)
        if loud.size == 0:
            fail("silent sentence: " + text[:40])
        mono = mono[max(0, loud[0] - 480): min(mono.size, loud[-1] + 2400)]
        mono = np.clip(mono * min(1.0, 0.92 / float(np.max(np.abs(mono)))), -0.92, 0.92)
        return np.asarray(np.round(mono * 32767), dtype="<i2")

    pause = np.zeros(SENTENCE_GAP * SPF, dtype="<i2")
    short = np.zeros(CLAUSE_GAP * SPF, dtype="<i2")
    out = {}
    for pi, text in enumerate(chapters[ci]["paragraphs"]):
        parts, pauses, size = [], [], 0
        for i, sentence in enumerate(sentences(text)):
            if i:
                pauses.append((size + pause.size // 2) // SPF)  # middle of the sentence pause, in frames
                parts.append(pause)
                size += pause.size
            for j, clause in enumerate(clauses(sentence)):
                if j:
                    parts.append(short)
                    size += short.size
                spoken = speak(clause)
                parts.append(spoken)
                size += spoken.size
        out[f"p{pi}"] = np.concatenate(parts)
        out[f"p{pi}_pauses"] = np.asarray(pauses, dtype="<i4")
    with open(out_file, "xb") as handle:
        np.savez(handle, **out)


def load_v2():
    spec = importlib.util.spec_from_file_location("ttsv2", ROOT / "scripts/generate-tts-v2.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def generate(out_dir: Path) -> dict:
    if os.environ.get("BDA_TTS_063_PRIVATE") != "TRUE":
        fail("explicit BDA_TTS_063_PRIVATE=TRUE opt-in required")
    script_bytes = SCRIPT.read_bytes()
    chapters = parse_script(script_bytes.decode("utf-8"))
    v2 = load_v2()
    fixed = os.environ.get("BDA_TTS_V2_MODEL_DIR")
    if CFG.get("provider") == "gemini":
        model, voices = Path("-"), Path("-")  # no local model: clips come from the Gemini cache
    elif fixed:
        model, voices = v2.ensure_model(Path(fixed), allow_download=False)
    else:
        model_dir = out_dir / "model"
        model_dir.mkdir(parents=True, exist_ok=True)
        model, voices = v2.ensure_model(model_dir, allow_download=True)

    import numpy as np

    # One short-lived child process per chapter holds the ONNX model; the parent never
    # loads it, so the peak stays at one chapter's synthesis (container cap 800 MiB).
    out_dir.mkdir(parents=True, exist_ok=True)
    clips, pauses = [], []
    for ci in range(len(chapters)):
        part = out_dir / f".chapter-{ci + 1}.npz"
        part.unlink(missing_ok=True)
        subprocess.run([sys.executable, "-I", str(Path(__file__).resolve()), "--speak-chapter", str(ci), str(part),
                        str(model), str(voices)], check=True, env={**os.environ, "BDA_TTS_063_PRIVATE": "TRUE"})
        with np.load(part) as data:
            for i in range(len(chapters[ci]["paragraphs"])):
                clips.append(data[f"p{i}"])
                pauses.append([int(x) for x in data[f"p{i}_pauses"]])
        part.unlink()
    plan = layout(chapters, [math.ceil(c.size / SPF) for c in clips])
    timeline = np.zeros(plan["durationFrames"] * SPF, dtype="<i2")
    k = 0
    words_total, speech_seconds = 0, 0.0
    for ch in plan["chapters"]:
        for p in ch["paragraphs"]:
            s = p["startFrame"] * SPF
            timeline[s:s + clips[k].size] = clips[k]
            words = len(p["text"].replace("—", " ").split())
            seconds = clips[k].size / RATE
            p.update(words=words, speechSeconds=round(seconds, 3), wordsPerSecond=round(words / seconds, 2),
                     sentencePauseFrames=[p["startFrame"] + f for f in pauses[k]])
            words_total += words
            speech_seconds += seconds
            k += 1
        print(f"063 TTS chapter {ch['index']}: frames {ch['startFrame']}-{ch['endFrame']}")

    out_dir.mkdir(parents=True, exist_ok=True)
    wav_path = out_dir / "film-063-narration.wav"
    with wave.open(str(wav_path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        step = RATE * 10  # write 10 s of stereo at a time
        for i in range(0, timeline.size, step):
            wav.writeframes(np.repeat(timeline[i:i + step, None], 2, axis=1).tobytes())
    digest = hashlib.sha256()
    with wav_path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            digest.update(chunk)
    report = {
        "scope": "063_PRIVATE_NARRATION", "variant": VARIANT, "provider": CFG.get("provider", "kokoro-onnx-local"), "published": False,
        "model": ("kokoro-v1.0" if CFG.get("provider") != "gemini" else os.environ.get("BDA_GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts")),
        "voice": VOICE if CFG.get("provider") != "gemini" else os.environ.get("BDA_GEMINI_VOICE", "Kore"), "language": LANG, "speed": SPEED, "sentenceGapFrames": SENTENCE_GAP, "maxWordsPerCall": MAX_WORDS, "clauseGapFrames": CLAUSE_GAP,
        "scriptSha256": hashlib.sha256(script_bytes).hexdigest(), "wavSha256": digest.hexdigest(),
        "sampleRate": RATE, "channels": 2, "fps": FPS,
        "words": words_total, "speechSeconds": round(speech_seconds, 2),
        "meanWordsPerSecond": round(words_total / speech_seconds, 2),
        **plan, "ownerAuditoryReviewRequired": True,
    }
    if VARIANT in ("v2", "v2g"):  # v2g: same music bed under the Gemini voice
        # DEC-071: own synthesized music bed of exactly the film length (no third-party material).
        spec = importlib.util.spec_from_file_location("music063", ROOT / "scripts/generate-music-063.py")
        music = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(music)
        music_path = out_dir / "film-063-music.wav"
        music.write_wav(str(music_path), plan["durationFrames"] / FPS, "calm")  # streamed, bounded memory
        report["music"] = {"file": music_path.name, "generator": "scripts/generate-music-063.py", "mood": "calm",
                           "sha256": hashlib.sha256(music_path.read_bytes()).hexdigest()}
    (out_dir / "film-063-narration-timing.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"063 TTS PASS: {words_total} words, {speech_seconds / 60:.1f} min speech, "
          f"{report['meanWordsPerSecond']} words/s, film {plan['durationFrames'] / FPS / 60:.2f} min")
    return report


if __name__ == "__main__":
    os.umask(0o077)  # private outputs: 0600 files
    try:
        if len(sys.argv) == 6 and sys.argv[1] == "--speak-chapter":
            if os.environ.get("BDA_TTS_063_PRIVATE") != "TRUE":
                fail("explicit BDA_TTS_063_PRIVATE=TRUE opt-in required")
            speak_chapter(int(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]), Path(sys.argv[5]))
        elif len(sys.argv) == 2:
            generate(Path(sys.argv[1]).resolve())
        else:
            fail("usage: generate-tts-063.py OUTPUT_DIR")
    except Exception as exc:
        print("063 TTS FAILED: " + type(exc).__name__ + ": " + str(exc)[:240], file=sys.stderr)
        sys.exit(1)
