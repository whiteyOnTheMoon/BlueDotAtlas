#!/usr/bin/env bash
# Roadmap 063: optional Gemini TTS upgrade (DEC-070) - fetch clips into a private cache.
#   --plan     requests, characters, estimated cost; no network, no key
#   --voices   6 short voice samples            (BDA_GEMINI_FETCH=TRUE)
#   --sample   chapter 1 in the chosen voice    (BDA_GEMINI_FETCH=TRUE)
#   --all      every spoken unit of script V2   (BDA_GEMINI_FETCH=TRUE)
#   --export   WAV files to listen to, from the cache; no network
# The API key lives ONLY in .private-046/secrets/.env.gemini (GEMINI_API_KEY=...,
# owner-only 0600). This script never prints or copies it. Cached clips are reused,
# so a rerun pays only for what is missing.
set -euo pipefail
umask 077
case "${1:-}" in --plan|--voices|--sample|--all|--export) ;; *) echo "Use --plan, --voices, --sample, --all or --export" >&2; exit 1 ;; esac
mode="$1"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
test "$root" = "$HOME/www/blueDotAtlas"
cd "$root"
uid="$(id -u)"; gid="$(id -g)"   # DEC-079: the server user (any UID), never root
[ "$uid" != 0 ] || { echo "run as your normal user, not root" >&2; exit 1; }
test "$(git branch --show-current)" = main
git diff --quiet
private_root="$root/.private-046"
secrets="$private_root/secrets"
keyfile="$secrets/.env.gemini"
cache="$private_root/gemini-cache"
samples="$private_root/gemini-samples"
image="bluedotatlas-private-v2tts:local"
no_go() { echo "063 GEMINI NO-GO: $*" >&2; exit 1; }
test "$(stat -c '%a:%u' "$private_root")" = "700:$uid"
git check-ignore -q "$private_root/secrets" || no_go ".private-046 not git-ignored"
test -z "$(git ls-files -- .private-046)"
actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
[ "$actual" = "$(git rev-parse HEAD)" ] || no_go "image $image revision does not match current main (rebuild needed)"
env_args=(-e BDA_GEMINI_TTS_MODEL="${BDA_GEMINI_TTS_MODEL:-gemini-2.5-flash-preview-tts}" -e BDA_GEMINI_VOICE="${BDA_GEMINI_VOICE:-Kore}")
if [ -n "${BDA_GEMINI_STYLE:-}" ]; then env_args+=(-e BDA_GEMINI_STYLE="$BDA_GEMINI_STYLE"); fi

if [ "$mode" = "--plan" ]; then
  docker run --user "$uid:$gid" --rm --pull never --init --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 256m --cpus 0.5 "${env_args[@]}" "$image" python3 -I scripts/fetch-tts-gemini-063.py --plan
  exit 0
fi
if [ "$mode" = "--export" ]; then
  [ -d "$cache" ] || no_go "no cache yet"
  mkdir -p -m 700 "$samples"
  docker run --user "$uid:$gid" --rm --pull never --init --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 256m --cpus 0.5 "${env_args[@]}" \
    --mount "type=bind,source=$cache,target=/gemini,readonly" --mount "type=bind,source=$samples,target=/samples" \
    "$image" python3 -I scripts/fetch-tts-gemini-063.py --export /gemini /samples
  ls -la "$samples"
  exit 0
fi
[ "$(printenv BDA_GEMINI_FETCH 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_GEMINI_FETCH=TRUE approval required (may cost money outside the free tier)"
[ -f "$keyfile" ] && [ ! -L "$keyfile" ] || no_go "key file $keyfile missing (create it yourself: GEMINI_API_KEY=...)"
[ "$(stat -c '%a:%u' "$keyfile")" = "600:$uid" ] || no_go "key file must be owner-only 0600"
mkdir -p -m 700 "$cache"
# Network is needed ONLY for this fetch (Google Gemini API); still read-only, no capabilities.
docker run --user "$uid:$gid" --rm --pull never --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --memory 256m --cpus 0.5 --pids-limit 32 --env-file "$keyfile" -e BDA_GEMINI_FETCH=TRUE \
  -e BDA_GEMINI_MAX_REQUESTS="${BDA_GEMINI_MAX_REQUESTS:-120}" "${env_args[@]}" \
  --mount "type=bind,source=$cache,target=/gemini" \
  "$image" python3 -I scripts/fetch-tts-gemini-063.py "$mode" /gemini
echo "063 GEMINI: cache $cache ($(ls "$cache" | grep -c '\.pcm$') clips); listen with --export"
