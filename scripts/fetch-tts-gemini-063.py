#!/usr/bin/env python3
"""Roadmap 063: optional Gemini TTS for the hurricane film (upgrade path of DEC-070).

Fetches one audio clip per spoken unit (sentence, or clause of a long sentence -
exactly the units generate-tts-063.py speaks) from the Gemini API and stores
it in a local cache. The film's narration is then assembled OFFLINE from that
cache by generate-tts-063.py (variant "v2g"), with the same layout as Kokoro.

* The API key is read ONLY from the environment (GEMINI_API_KEY) and never
  printed or written anywhere.
* Every clip is cached under a hash of (model, voice, style, text): a rerun only
  fetches what is missing, so nothing is paid twice.
* --plan shows requests, characters and an estimated cost WITHOUT network.
* --sample fetches only voice samples and/or chapter 1 (a few requests).
* A hard request cap (BDA_GEMINI_MAX_REQUESTS) and a pause between requests
  protect against runaway costs and free-tier rate limits.

Usage:
  python3 scripts/fetch-tts-gemini-063.py --plan
  GEMINI_API_KEY=... BDA_GEMINI_FETCH=TRUE python3 scripts/fetch-tts-gemini-063.py --voices CACHE_DIR
  GEMINI_API_KEY=... BDA_GEMINI_FETCH=TRUE python3 scripts/fetch-tts-gemini-063.py --sample CACHE_DIR
  GEMINI_API_KEY=... BDA_GEMINI_FETCH=TRUE python3 scripts/fetch-tts-gemini-063.py --all CACHE_DIR
"""

import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "docs/film/hurricanes-9min-script-v2.md"
API = os.environ.get("BDA_GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta")
MODEL = os.environ.get("BDA_GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts")
VOICE = os.environ.get("BDA_GEMINI_VOICE", "Kore")
STYLE = os.environ.get("BDA_GEMINI_STYLE",
                       "Read aloud as a warm, engaging documentary narrator, calm but with quiet suspense:")
SAMPLE_VOICES = ["Kore", "Charon", "Aoede", "Orus", "Puck", "Iapetus"]
SAMPLE_TEXT = ("In September 2026, a tropical storm formed off the Pacific coast of Mexico. "
               "Its name was Polo. Then it began to change.")
AUDIO_TOKENS_PER_SECOND = 25        # Gemini audio output token rate
USD_PER_M_AUDIO_TOKENS = 10.0       # paid rate checked 2026-12-04 (free tier: no charge)


def fail(message: str) -> None:
    raise RuntimeError("063 GEMINI GATE: " + message)


def units() -> list:
    """The exact spoken units of script V2 (sentences, long ones split once)."""
    spec = importlib.util.spec_from_file_location("tts063", ROOT / "scripts/generate-tts-063.py")
    tts = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tts)
    out = []
    for ci, chapter in enumerate(tts.parse_script(SCRIPT.read_text(encoding="utf-8"))):
        for paragraph in chapter["paragraphs"]:
            for sentence in tts.sentences(paragraph):
                for clause in tts.clauses(sentence):
                    out.append({"chapter": ci + 1, "text": clause})
    return out


def cache_key(text: str, voice: str = VOICE, model: str = MODEL, style: str = STYLE) -> str:
    return hashlib.sha256(json.dumps([model, voice, style, text]).encode("utf-8")).hexdigest()


def request_body(text: str, voice: str) -> dict:
    return {
        "contents": [{"parts": [{"text": f"{STYLE} {text}"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    }


def parse_audio(payload: dict) -> tuple:
    """(pcm16 mono bytes, sample rate) from a generateContent response."""
    for cand in payload.get("candidates", []):
        for part in (cand.get("content") or {}).get("parts", []):
            data = part.get("inlineData") or part.get("inline_data")
            if data and data.get("data"):
                mime = data.get("mimeType") or data.get("mime_type") or ""
                rate = int(re.search(r"rate=(\d+)", mime).group(1)) if "rate=" in mime else 24000
                return base64.b64decode(data["data"]), rate
    reason = [c.get("finishReason") for c in payload.get("candidates", [])]
    fail(f"response without audio (finishReason {reason}); model or request format may have changed")


def fetch_one(text: str, voice: str, key: str, timeout: int = 120) -> tuple:
    req = urllib.request.Request(
        f"{API}/models/{MODEL}:generateContent", method="POST",
        data=json.dumps(request_body(text, voice)).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return parse_audio(json.loads(resp.read()))
        except urllib.error.HTTPError as err:
            if err.code in (429, 500, 503) and attempt < 4:
                time.sleep(min(60, 5 * 2 ** attempt))
                continue
            fail(f"HTTP {err.code} from Gemini ({err.reason}); key, quota or model access")
    fail("no response after retries")


def store(cache: Path, key: str, pcm: bytes, rate: int, meta: dict) -> None:
    (cache / f"{key}.pcm").write_bytes(pcm)
    (cache / f"{key}.json").write_text(json.dumps({**meta, "rate": rate, "bytes": len(pcm)}) + "\n")


def run(mode: str, cache: Path) -> dict:
    items = units()
    if mode == "--voices":
        todo = [{"text": SAMPLE_TEXT, "voice": v} for v in SAMPLE_VOICES]
    else:
        chosen = items if mode == "--all" else [u for u in items if u["chapter"] == 1]
        todo = [{"text": u["text"], "voice": VOICE} for u in chosen]
    chars = sum(len(t["text"]) for t in todo)
    est_seconds = chars / 15          # ~15 characters per spoken second
    plan = {"mode": mode, "model": MODEL, "voice": VOICE, "requests": len(todo), "characters": chars,
            "estimatedAudioSeconds": round(est_seconds),
            "estimatedPaidUsd": round(est_seconds * AUDIO_TOKENS_PER_SECOND * USD_PER_M_AUDIO_TOKENS / 1e6, 3)}
    if cache is None:
        return plan
    if os.environ.get("BDA_GEMINI_FETCH") != "TRUE":
        fail("explicit BDA_GEMINI_FETCH=TRUE opt-in required")
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        fail("GEMINI_API_KEY is not set")
    cap = int(os.environ.get("BDA_GEMINI_MAX_REQUESTS", "120"))
    pause = float(os.environ.get("BDA_GEMINI_PAUSE_SECONDS", "7"))  # free tier: few requests per minute
    cache.mkdir(parents=True, exist_ok=True)
    fetched = skipped = 0
    for t in todo:
        k = cache_key(t["text"], t["voice"])
        if (cache / f"{k}.pcm").exists():
            skipped += 1
            continue
        if fetched >= cap:
            fail(f"request cap {cap} reached; rerun to continue (cached clips are kept)")
        pcm, rate = fetch_one(t["text"], t["voice"], key)
        store(cache, k, pcm, rate, {"text": t["text"], "voice": t["voice"], "model": MODEL, "style": STYLE})
        fetched += 1
        print(f"063 GEMINI {fetched + skipped}/{len(todo)}: {t['voice']} {len(pcm) / 2 / rate:.1f}s", flush=True)
        time.sleep(pause)
    plan.update(fetched=fetched, cached=skipped)
    print(f"063 GEMINI PASS: {fetched} fetched, {skipped} already cached, {len(todo)} units ({mode})")
    return plan


def export(cache: Path, out: Path) -> list:
    """WAV files for listening: one per voice sample, plus chapter 1 if it is cached (no network)."""
    import wave
    out.mkdir(parents=True, exist_ok=True)
    written = []

    def write(name, pcm, rate):
        with wave.open(str(out / name), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(pcm)
        written.append(name)

    for v in SAMPLE_VOICES:
        k = cache / f"{cache_key(SAMPLE_TEXT, v)}.pcm"
        if k.exists():
            write(f"gemini-voice-{v}.wav", k.read_bytes(), json.loads(k.with_suffix(".json").read_text())["rate"])
    chapter1 = [u for u in units() if u["chapter"] == 1]
    files = [cache / f"{cache_key(u['text'])}.pcm" for u in chapter1]
    if files and all(f.exists() for f in files):
        rate = json.loads(files[0].with_suffix(".json").read_text())["rate"]
        gap = b"\x00\x00" * int(rate * 0.4)
        write(f"gemini-chapter1-{VOICE}.wav", gap.join(f.read_bytes() for f in files), rate)
    print("063 GEMINI EXPORT: " + (", ".join(written) or "nothing cached yet"))
    return written


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if len(sys.argv) == 2 and sys.argv[1] == "--plan":
            for m in ("--voices", "--sample", "--all"):
                print(json.dumps(run(m, None)))
        elif len(sys.argv) == 4 and sys.argv[1] == "--export":
            export(Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve())
        elif len(sys.argv) == 3 and sys.argv[1] in ("--voices", "--sample", "--all"):
            run(sys.argv[1], Path(sys.argv[2]).resolve())
        else:
            fail("usage: --plan | --voices|--sample|--all CACHE_DIR | --export CACHE_DIR OUT_DIR")
    except Exception as exc:  # never echo the key; messages above contain none
        print("063 GEMINI FAILED: " + type(exc).__name__ + ": " + str(exc)[:300], file=sys.stderr)
        sys.exit(1)
