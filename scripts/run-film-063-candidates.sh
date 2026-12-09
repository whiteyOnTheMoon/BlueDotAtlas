#!/usr/bin/env bash
# Roadmap 063: private VPS staging + offline review of the 9-minute film's media
# candidates (contact sheets for owner viewing). NEVER publishes.
#   --check   read-only: plan, private folders, image revision; no network, no writes
#   --stage   download candidates (BDA_FILM_063_STAGE=TRUE), host node, svs.gsfc.nasa.gov only
#   --review  offline container: SHA re-check, stream probe, contact sheets
#   --stage-approved  owner-approved clips from assets/film/rights-manifest-063.json
#                     (BDA_FILM_063_MEDIA_STAGE=TRUE): pinned SHA/size, resumable,
#                     into .private-046/stage/film/.private-063/
set -euo pipefail
umask 077
if [ "$#" -ne 1 ] || { [ "$1" != "--check" ] && [ "$1" != "--stage" ] && [ "$1" != "--review" ] && [ "$1" != "--stage-approved" ]; }; then
  echo "Use --check, then separately approved --stage, --review or --stage-approved" >&2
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
candidates="$stage/film/.candidates-063"
review="$private_root/review-063"
image="bluedotatlas-private-ffmpeg046:local"
no_go() { echo "063 CANDIDATES NO-GO: $*" >&2; exit 1; }

if [ ! -d "$stage" ] || [ -L "$private_root" ] || [ -L "$stage" ]; then no_go "project-local stage $stage missing"; fi
test "$(stat -c '%a:%u' "$private_root")" = "700:$uid"
git check-ignore -q "$private_root/stage" || no_go ".private-046 not git-ignored"
test -z "$(git ls-files -- .private-046)"
free_gib="$(df -P -BG "$private_root" | awk 'NR==2 {gsub("G", "", $4); print $4}')"
echo "063 CANDIDATES host: free disk ${free_gib} GiB (needs 10)"
[ "$free_gib" -ge 10 ] || no_go "need >= 10 GiB free disk"

case "$mode" in
--check)
  node scripts/stage-film-063.mjs --check
  node scripts/stage-film-063.mjs --check-approved
  actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
  [ "$actual" = "$(git rev-parse HEAD)" ] || echo "063 CANDIDATES: image $image needs a rebuild for --review (revision differs)"
  [ -e "$candidates" ] && echo "063 CANDIDATES: already staged in $candidates"
  [ -e "$review" ] && echo "063 CANDIDATES: review folder $review already exists"
  echo "063 CANDIDATES PREFLIGHT PASS: no downloads or file writes"
  ;;
--stage)
  [ "$(printenv BDA_FILM_063_STAGE 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_STAGE=TRUE approval required"
  [ ! -e "$candidates" ] || no_go "candidates already staged; refuse overwrite"
  BDA_FILM_063_STAGE=TRUE timeout --signal=TERM 3600s node scripts/stage-film-063.mjs --stage
  ;;
--stage-approved)
  [ "$(printenv BDA_FILM_063_MEDIA_STAGE 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_MEDIA_STAGE=TRUE approval required"
  # Resumable: verified clips are kept, missing ones fetched and checked against the pinned SHA.
  BDA_FILM_063_MEDIA_STAGE=TRUE timeout --signal=TERM 7200s node scripts/stage-film-063.mjs --stage-approved
  ;;
--review)
  actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
  [ "$actual" = "$(git rev-parse HEAD)" ] || no_go "image $image revision does not match current main (rebuild needed)"
  [ -f "$candidates/pins.json" ] || no_go "run --stage first"
  [ ! -e "$review" ] && [ ! -L "$review" ] || no_go "review folder exists; refuse overwrite"
  mkdir -m 700 "$review"
  docker run --user "$uid:$gid" --rm --init --pull never --network none \
    --cpus 0.5 --memory 512m --memory-swap 512m --pids-limit 100 \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp:rw,nosuid,size=64m,uid=$uid,gid=$gid \
    --mount "type=bind,source=$stage,target=/source,readonly" \
    --mount "type=bind,source=$review,target=/review" \
    --workdir /app --entrypoint /usr/local/bin/node "$image" \
    scripts/review-film-063.mjs
  cat "$review/review-063.md"
  echo "063 CANDIDATES REVIEW: contact sheets in $review (owner-only); download and view, then decide per candidate"
  ;;
esac
