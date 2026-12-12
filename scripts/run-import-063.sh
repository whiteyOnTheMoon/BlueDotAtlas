#!/usr/bin/env bash
# Roadmap 063: show a privately rendered long film in the protected admin player.
#   scripts/run-import-063.sh --check  PROJECT_ID   read-only checks, no writes
#   scripts/run-import-063.sh --import PROJECT_ID   copy + register (BDA_FILM_063_IMPORT=TRUE)
# PROJECT_ID is the UUID from the admin URL /admin/projects/<uuid>.
# BDA_FILM_063_VARIANT (v1|v2|v2g, default v2g) selects the film folder of run-film-063.sh.
# One-off `compose run --rm` of the import063 service (renderer046film image, profile
# film-063-import, film folder read-only). db/web/cloudflared/workers are NOT restarted.
# Nothing is published; rights stay `unreviewed`; the file stays in .private-046/media.
# Needs the same environment as the renderer046film deployment (BDA_WORKER_ENV_FILE etc.).
set -euo pipefail
umask 077
if [ "$#" -ne 2 ] || { [ "$1" != "--check" ] && [ "$1" != "--import" ]; }; then
  echo "Use --check PROJECT_ID, then separately approved --import PROJECT_ID" >&2
  exit 1
fi
mode="$1"
project="$2"
root="$(cd "$(dirname "$0")/.." && pwd -P)"
test "$root" = "$HOME/www/blueDotAtlas"
cd "$root"
uid="$(id -u)"; gid="$(id -g)"   # DEC-079: the server user (any UID), never root
[ "$uid" != 0 ] || { echo "run as your normal user, not root" >&2; exit 1; }
test "$(git branch --show-current)" = main
git diff --quiet
no_go() { echo "063 IMPORT NO-GO: $*" >&2; exit 1; }
[[ "$project" =~ ^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$ ]] || no_go "PROJECT_ID must be the project UUID from the admin URL"
variant="${BDA_FILM_063_VARIANT:-v2g}"
case "$variant" in
  v1) film="$root/.private-046/film-063-01" ;;
  v2) film="$root/.private-046/film-063v2-01" ;;
  v2g) film="$root/.private-046/film-063v2g-01" ;;
  *) no_go "unknown BDA_FILM_063_VARIANT $variant" ;;
esac
media="$root/.private-046/media"
image="bluedotatlas-renderer046film:local"
[ -f "$film/scene-v1.mp4" ] && [ -f "$film/scene-v1.mp4.receipt.json" ] || no_go "finished film missing in $film (run-film-063.sh --film)"
[ -d "$media" ] && [ ! -L "$media" ] || no_go "private media folder $media missing"
git check-ignore -q "$media" || no_go ".private-046 not git-ignored"
size="$(stat -c %s "$film/scene-v1.mp4")"
[ "$size" -le $((1536 * 1024 * 1024)) ] || no_go "film is $((size / 1048576)) MiB; the long-film limit is 1536 MiB (DEC-083)"
expected="$(git rev-parse HEAD)"
actual="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
[ "$actual" = "$expected" ] || no_go "image $image revision does not match current main (rebuild renderer046film first)"
# Same compose files as the running web container, plus the 046 overlay.
files="$(docker inspect bluedotatlas-web-1 --format '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' 2>/dev/null || true)"
[ -n "$files" ] || no_go "cannot read the compose files of bluedotatlas-web-1"
compose=(docker compose)
IFS=',' read -r -a list <<<"$files"
for f in "${list[@]}"; do compose+=(-f "$f"); done
case ",$files," in *"/compose.render-046.yml,"*) ;; *) compose+=(-f "$root/compose.render-046.yml") ;; esac
compose+=(--profile film-063-import)
export BDA_MEDIA_UID="$uid" BDA_MEDIA_GID="$gid" BDA_046_MEDIA_HOST="$media" BDA_FILM_063_IMPORT_DIR="$film" BDA_PILOT_046_GIT_SHA="$expected"
"${compose[@]}" config --quiet || no_go "compose configuration incomplete (export the same BDA_*_ENV_FILE variables as for renderer046film)"
echo "063 IMPORT: variant $variant, $((size / 1048576)) MiB, project $project"

if [ "$mode" = "--check" ]; then
  echo "063 IMPORT PREFLIGHT PASS: nothing written; run --import with BDA_FILM_063_IMPORT=TRUE"
  exit 0
fi
[ "$(printenv BDA_FILM_063_IMPORT 2>/dev/null || true)" = "TRUE" ] || no_go "explicit BDA_FILM_063_IMPORT=TRUE approval required"
free_mib="$(df -P -BM "$media" | awk 'NR==2 {gsub("M", "", $4); print $4}')"
[ "$free_mib" -ge $((size / 1048576 + 1024)) ] || no_go "not enough free disk for a private copy plus 1 GiB reserve"
"${compose[@]}" run --rm --no-deps import063 "$project" "$variant"
echo "063 IMPORT DONE: open /admin/projects/$project/video in the admin (private, unpublished)"
