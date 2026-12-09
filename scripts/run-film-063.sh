#!/usr/bin/env bash
# Roadmap 063: private ~9-minute hurricane film on the VPS. NEVER a publish job.
#   --check  read-only preflight (assets/SHA/lengths, scene reproducible, images, memory)
#   --tts    narration into .private-046/film-063-tts-01 (BDA_FILM_063_TTS_PRIVATE=TRUE)
#   --film   film into .private-046/film-063-01 (BDA_FILM_063_PRIVATE=TRUE); after any
#            stop, the same command RESUMES at the first unfinished part (062)
# BDA_FILM_063_VARIANT=v2 selects the rework (script V2, af_heart, own music, grade);
# default v1 is the first 9-minute film. Each variant has its own private folders.
# Everything stays inside the project folder in the git-/docker-ignored .private-046/.
set -euo pipefail
umask 077
if [ "$#" -ne 1 ] || { [ "$1" != "--check" ] && [ "$1" != "--tts" ] && [ "$1" != "--film" ]; }; then
  echo "Use --check, then separately approved --tts and --film" >&2
  exit 1
fi
mode="$1"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
test "$root" = "$HOME/www/blueDotAtlas"
cd "$root"
uid="$(id -u)"; gid="$(id -g)"   # DEC-079: the server user (any UID), never root
[ "$uid" != 0 ] || { echo "run as your normal user, not root" >&2; exit 1; }
test "$(git branch --show-current)" = main
git diff --quiet
git diff --cached --quiet
private_root="$root/.private-046"
stage="$private_root/stage"
variant="${BDA_FILM_063_VARIANT:-v1}"
case "$variant" in
  v1) voice="$private_root/film-063-tts-01"; out="$private_root/film-063-01" ;;
  v2) voice="$private_root/film-063v2-tts-01"; out="$private_root/film-063v2-01" ;;
  v2g) voice="$private_root/film-063v2g-tts-01"; out="$private_root/film-063v2g-01" ;;
  *) echo "063 FILM NO-GO: unknown BDA_FILM_063_VARIANT $variant" >&2; exit 1 ;;
esac
tts_image="bluedotatlas-private-v2tts:local"
film_image="bluedotatlas-private-ffmpeg046:local"
run_id="$(date +%Y%m%d%H%M%S)"
tts_name="bluedotatlas-063-tts-$run_id"
film_name="bluedotatlas-063-film-$run_id"
no_go() { echo "063 FILM NO-GO: $*" >&2; exit 1; }

if [ ! -d "$stage" ] || [ -L "$private_root" ] || [ -L "$stage" ]; then no_go "project-local stage $stage missing"; fi
test "$(stat -c '%a:%u' "$private_root")" = "700:$uid"
git check-ignore -q "$private_root/stage" || no_go ".private-046 not git-ignored"
test -z "$(git ls-files -- .private-046)"
test -d "$stage/film/.private-063" || no_go "063 clips not staged (run-film-063-candidates.sh --stage-approved)"
command -v docker >/dev/null
command -v timeout >/dev/null
expected="$(git rev-parse HEAD)"
for image in "$tts_image" "$film_image"; do
  actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
  [ "$actual" = "$expected" ] || no_go "image $image revision does not match current main (rebuild needed)"
done
if [ -n "$(docker ps -q --filter "ancestor=$film_image")" ] || [ -n "$(docker ps -q --filter "ancestor=$tts_image")" ]; then
  no_go "another private render or TTS container is running"
fi

mem_mib() { awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo; }
need_tts=3104   # 800 MiB cap; measured peak 732 MiB (one child process per chapter)
need_film=2816  # 512 MiB cap; single-thread streaming FFmpeg/rsvg steps
free_gib="$(df -P -BG "$private_root" | awk 'NR==2 {gsub("G", "", $4); print $4}')"
echo "063 FILM variant: $variant (voice $voice, output $out)"
echo "063 FILM host: MemAvailable $(mem_mib) MiB (TTS needs $need_tts, film $need_film), free disk ${free_gib} GiB (needs 8)"
[ "$free_gib" -ge 8 ] || no_go "need >= 8 GiB free disk"

preflight() {
  local voice_mount=()
  if [ -d "$voice" ]; then voice_mount=(--mount "type=bind,source=$voice,target=/voice,readonly"); fi
  docker run --user "$uid:$gid" --rm --init --pull never --network none \
    --cpus 0.5 --memory 512m --memory-swap 512m --pids-limit 100 \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp:rw,nosuid,size=16m,uid=$uid,gid=$gid \
    --mount "type=bind,source=$stage,target=/source,readonly" \
    "${voice_mount[@]}" \
    -e BDA_FILM_063_VARIANT="$variant" \
    --workdir /app --entrypoint /usr/local/bin/node "$film_image" \
    scripts/render-film-063.mjs --preflight
}

watchdog_pid=""
watch_container() {
  local name="$1"
  (
    while [ "$(docker inspect "$name" --format '{{.State.Running}}' 2>/dev/null || true)" != "true" ]; do sleep 1; done
    while [ "$(docker inspect "$name" --format '{{.State.Running}}' 2>/dev/null || true)" = "true" ]; do
      if [ "$(mem_mib)" -lt 2048 ]; then
        echo "063 FILM HOST PRESSURE STOP: below 2048 MiB MemAvailable (rerun later; --film resumes)" >&2
        docker stop --timeout 10 "$name" >/dev/null 2>&1 || true
        break
      fi
      sleep 1
    done
  ) &
  watchdog_pid="$!"
}
cleanup() {
  local rc="$?"
  trap - EXIT
  if [ -n "$watchdog_pid" ]; then kill "$watchdog_pid" >/dev/null 2>&1 || true; wait "$watchdog_pid" >/dev/null 2>&1 || true; fi
  for name in "$tts_name" "$film_name"; do
    if [ "$rc" -ne 0 ] && [ "$(docker inspect "$name" --format '{{.State.Running}}' 2>/dev/null || true)" = "true" ]; then
      docker stop --timeout 10 "$name" >/dev/null 2>&1 || true
    fi
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
finish() {
  local name="$1" rc="$2" state
  state="$(docker inspect "$name" --format '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}}' 2>/dev/null || true)"
  echo "063 FILM: invocation=$rc container=$state"
  if [ "$rc" -ne 0 ] || [ "$state" != "exited 0 false" ]; then
    echo "063 FILM STOP: output and diagnostic container $name preserved" >&2
    exit 1
  fi
  docker rm "$name" >/dev/null
}

case "$mode" in
--check)
  preflight
  [ ! -e "$out/scene-v1.mp4" ] || no_go "film already exists in $out; refuse overwrite"
  [ -d "$out/.work-scene-v1" ] && echo "063 FILM: unfinished render in $out; --film resumes it"
  echo "063 FILM PRIVATE PREFLIGHT PASS: no rendering or file writes"
  ;;
--tts)
  [ "$(printenv BDA_FILM_063_TTS_PRIVATE 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_TTS_PRIVATE=TRUE approval required"
  # An EMPTY folder (left by a refused or aborted earlier attempt) may be reused; anything else is never overwritten.
  if [ -L "$voice" ] || { [ -e "$voice" ] && { [ ! -d "$voice" ] || [ -n "$(ls -A "$voice")" ]; }; }; then
    no_go "narration $voice exists and is not empty; refuse overwrite"
  fi
  [ "$(mem_mib)" -ge "$need_tts" ] || no_go "need >= $need_tts MiB MemAvailable for TTS"
  gemini_mount=()
  if [ "$variant" = "v2g" ]; then
    # Offline assembly from the Gemini cache filled by run-gemini-063.sh --all (no network here).
    [ -d "$private_root/gemini-cache" ] || no_go "Gemini cache missing (run-gemini-063.sh --all)"
    gemini_mount=(--mount "type=bind,source=$private_root/gemini-cache,target=/gemini,readonly"
      -e BDA_TTS_063_GEMINI_CACHE=/gemini -e BDA_GEMINI_TTS_MODEL="${BDA_GEMINI_TTS_MODEL:-gemini-2.5-flash-preview-tts}"
      -e BDA_GEMINI_VOICE="${BDA_GEMINI_VOICE:-Kore}")
    if [ -n "${BDA_GEMINI_STYLE:-}" ]; then gemini_mount+=(-e BDA_GEMINI_STYLE="$BDA_GEMINI_STYLE"); fi
  fi
  [ -d "$voice" ] || mkdir -m 700 "$voice"
  test "$(stat -c '%a:%u' "$voice")" = "700:$uid"
  watch_container "$tts_name"
  echo "063 TTS: variant $variant, sentence by sentence, offline (no network), 800 MiB cap"
  if timeout --signal=TERM --kill-after=30s 3600s docker run --user "$uid:$gid" \
    --name "$tts_name" --pull never --init --network none \
    --cpus 0.5 --memory 800m --memory-swap 800m --pids-limit 64 \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp:rw,nosuid,exec,size=64m,uid=$uid,gid=$gid \
    -e BDA_TTS_063_PRIVATE=TRUE -e BDA_TTS_063_VARIANT="$variant" \
    "${gemini_mount[@]}" \
    --mount "type=bind,source=$voice,target=/voice" \
    "$tts_image" python3 -I scripts/generate-tts-063.py /voice
  then rc=0; else rc=$?; fi
  finish "$tts_name" "$rc"
  preflight
  echo "063 TTS PRIVATE PASS: $voice (owner-only); owner listening review required"
  ;;
--film)
  [ "$(printenv BDA_FILM_063_PRIVATE 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_PRIVATE=TRUE approval required"
  [ -d "$voice" ] || no_go "run --tts first"
  [ ! -e "$out/scene-v1.mp4" ] || no_go "film already exists in $out; refuse overwrite"
  preflight
  [ "$(mem_mib)" -ge "$need_film" ] || no_go "need >= $need_film MiB MemAvailable immediately before render"
  if [ ! -d "$out" ]; then mkdir -m 700 "$out"; fi
  test ! -L "$out" && test "$(stat -c '%a:%u' "$out")" = "700:$uid"
  watch_container "$film_name"
  echo "063 FILM: private ~8.6 min streaming render (Scene-Director V1), offline, 0.5 CPU, 512 MiB; expect about 1.5-2 h"
  if timeout --signal=TERM --kill-after=30s 21600s docker run --user "$uid:$gid" \
    --name "$film_name" --pull never --init --network none \
    --cpus 0.5 --memory 512m --memory-swap 512m --pids-limit 120 \
    --ulimit fsize=2147483648:2147483648 \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp:rw,nosuid,size=64m,uid=$uid,gid=$gid \
    -e HOME=/home/node -e BDA_FILM_063_PRIVATE=TRUE -e BDA_FILM_063_VARIANT="$variant" \
    --mount "type=bind,source=$stage,target=/source,readonly" \
    --mount "type=bind,source=$voice,target=/voice,readonly" \
    --mount "type=bind,source=$out,target=/review" \
    --workdir /app --entrypoint /usr/local/bin/node "$film_image" \
    scripts/render-film-063.mjs --render
  then rc=0; else rc=$?; fi
  finish "$film_name" "$rc"
  test -f "$out/scene-v1.mp4" && test -f "$out/scene-v1.mp4.receipt.json"
  docker run --user "$uid:$gid" --rm --init --pull never --network none --cpus 0.5 --memory 512m --memory-swap 512m --pids-limit 100 \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --mount "type=bind,source=$out,target=/review,readonly" --entrypoint /usr/bin/ffprobe "$film_image" \
    -v error -select_streams v:0 -show_entries stream=nb_frames,avg_frame_rate,width,height -of csv=p=0 /review/scene-v1.mp4
  echo "063 FILM PRIVATE PASS: $out/scene-v1.mp4 (owner-only, full decode OK in renderer); not published, owner review required"
  ;;
esac
