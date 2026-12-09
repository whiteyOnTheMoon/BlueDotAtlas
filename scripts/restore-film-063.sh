#!/usr/bin/env bash
# DEC-079: restore the private media of the hurricane film (063) on a NEW server.
#   --check    read-only: plan, folders, image revision, disk; no network, no writes
#   --restore  (BDA_FILM_063_RESTORE=TRUE) resumable, pinned SHA-256:
#              1. brand intro/outro copied from Git (assets/brand/motion/final)
#              2. 046 pilot + V2 sources and the approved 063 clips downloaded from the
#                 official URLs of the rights manifests (film image, network ONLY here)
#              3. 1080p proxy of the 4K NOAA Helene clip (offline FFmpeg)
# Everything stays in the project folder under .private-046/ (git-/docker-ignored).
# Verified files are kept, nothing is overwritten or deleted, nothing is published.
set -euo pipefail
umask 077
if [ "$#" -ne 1 ] || { [ "$1" != "--check" ] && [ "$1" != "--restore" ]; }; then
  echo "Use --check, then separately approved --restore" >&2
  exit 1
fi
mode="$1"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
test "$root" = "$HOME/www/blueDotAtlas"
cd "$root"
uid="$(id -u)"; gid="$(id -g)"
[ "$uid" != 0 ] || { echo "063 RESTORE NO-GO: run as your normal user, not root" >&2; exit 1; }
test "$(git branch --show-current)" = main
git diff --quiet
git diff --cached --quiet
no_go() { echo "063 RESTORE NO-GO: $*" >&2; exit 1; }
private_root="$root/.private-046"
stage="$private_root/stage"
image="bluedotatlas-private-ffmpeg046:local"
proxy_dir="$stage/pilot/.private-046/hd-proxy-046"
git check-ignore -q "$private_root/stage" || no_go ".private-046 not git-ignored"
test -z "$(git ls-files -- .private-046)"
actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
[ "$actual" = "$(git rev-parse HEAD)" ] || no_go "image $image revision does not match current main (build it first)"
free_gib="$(df -P -BG "$root" | awk 'NR==2 {gsub("G", "", $4); print $4}')"
echo "063 RESTORE host: user $uid, free disk ${free_gib} GiB (needs 10)"
[ "$free_gib" -ge 10 ] || no_go "need >= 10 GiB free disk"
for d in "$private_root" "$stage"; do
  if [ -e "$d" ] || [ -L "$d" ]; then
    [ -d "$d" ] && [ ! -L "$d" ] && [ "$(stat -c '%a:%u' "$d")" = "700:$uid" ] || no_go "$d must be a private 0700 folder of user $uid"
  fi
done
common=(--rm --init --pull never --user "$uid:$gid" --read-only --cap-drop ALL --security-opt no-new-privileges
  --cpus 0.5 --memory 512m --memory-swap 512m --pids-limit 100 --tmpfs "/tmp:rw,nosuid,size=64m,uid=$uid,gid=$gid" -e HOME=/tmp)

if [ "$mode" = "--check" ]; then
  docker run "${common[@]}" --network none --workdir /app --entrypoint /usr/local/bin/node "$image" scripts/restore-media-063.mjs --check
  [ -d "$stage" ] && echo "063 RESTORE: stage exists; --restore keeps verified files and fetches only missing ones"
  echo "063 RESTORE PREFLIGHT PASS: no downloads or file writes"
  exit 0
fi

[ "$(printenv BDA_FILM_063_RESTORE 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_RESTORE=TRUE approval required"
mkdir -p -m 700 "$private_root" "$stage"
chmod 700 "$private_root" "$stage"

# 1. Brand clips: our own files, tracked in Git; copy unchanged, never overwrite a different file.
brand="$stage/brand/motion/final"
mkdir -p -m 700 "$stage/brand" "$stage/brand/motion" "$brand"
for name in "BlueDotAtlas Intro.mp4" "BlueDotAtlas_Outro.mp4"; do
  src="assets/brand/motion/final/$name"
  [ -f "$src" ] && [ ! -L "$src" ] || no_go "brand clip $src missing in Git checkout"
  if [ -e "$brand/$name" ]; then
    cmp -s "$src" "$brand/$name" || no_go "$brand/$name differs from Git; not overwritten"
    echo "063 RESTORE KEPT (identical): brand $name"
  else
    install -m 600 "$src" "$brand/$name"
    echo "063 RESTORE COPIED: brand $name"
  fi
done

# 2. Official sources + approved 063 clips (network only for this container).
set +e
timeout --signal=TERM --kill-after=30s 7200s docker run "${common[@]}" \
  --mount "type=bind,source=$private_root,target=/work/.private-046" \
  -e BDA_FILM_063_RESTORE=TRUE -e BDA_FILM_063_RESTORE_ROOT=/work \
  --workdir /app --entrypoint /usr/local/bin/node "$image" scripts/restore-media-063.mjs --restore
rc=$?
set -e
[ "$rc" -eq 0 ] || no_go "downloads incomplete (exit $rc); rerun --restore to resume"

# 3. 1080p proxy of the 4K Helene original (same settings as 046), offline.
if [ -f "$proxy_dir/P60-VID-003-hd.mp4" ]; then
  echo "063 RESTORE KEPT: HD proxy P60-VID-003-hd.mp4"
else
  mkdir -p -m 700 "$proxy_dir"
  rm -f "$proxy_dir/P60-VID-003-hd.part.mp4"
  timeout --signal=TERM --kill-after=30s 3600s docker run "${common[@]}" --network none \
    --memory 2048m --memory-swap 2048m --ulimit fsize=268435456:268435456 \
    --mount "type=bind,source=$stage,target=/source,readonly" \
    --mount "type=bind,source=$proxy_dir,target=/proxy" \
    --entrypoint /usr/bin/ffmpeg "$image" \
    -nostdin -hide_banner -loglevel warning \
    -i /source/pilot/.private-046/P60-VID-003.mp4 \
    -map 0:v:0 -vf "scale=1920:1080:flags=lanczos,format=yuv420p" \
    -c:v libx264 -preset veryfast -crf 23 -threads 1 -filter_threads 1 \
    -an -sn -dn -movflags +faststart -n /proxy/P60-VID-003-hd.part.mp4
  chmod 600 "$proxy_dir/P60-VID-003-hd.part.mp4"
  mv -n "$proxy_dir/P60-VID-003-hd.part.mp4" "$proxy_dir/P60-VID-003-hd.mp4"
  echo "063 RESTORE CREATED: HD proxy P60-VID-003-hd.mp4 ($(stat -c %s "$proxy_dir/P60-VID-003-hd.mp4") bytes)"
fi
test -z "$(git ls-files -- .private-046)"
echo "063 RESTORE PASS: private film media in $stage (not published). Next: run-film-063.sh --check"
