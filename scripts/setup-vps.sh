#!/usr/bin/env bash
# BlueDotAtlas DEC-077: set up the project on a FRESH VPS in ONE folder.
#
#   cd ~/www/blueDotAtlas && bash scripts/setup-vps.sh
#
# Everything of the project lives in ~/www/blueDotAtlas:
#   code (Git checkout), private 0600 settings (.env.bda.*), Compose settings (.env),
#   PostgreSQL data (.data/pgdata) and later private media (.private-046/).
# Starts ONLY the bluedotatlas services db, web, cloudflared and runs the DB migration.
# No administrator, no renderer, no media, no paid provider. Other Docker projects
# on the server are never touched. Safe to run again: existing settings and data are
# kept, nothing is deleted or overwritten.
set +x
set -euo pipefail
umask 077
export LC_ALL=C

stop() { echo "STOP: $*" >&2; exit 1; }

root="$HOME/www/blueDotAtlas"
[[ "$(id -u)" != "0" ]] || stop "run as your normal user (e.g. ap), not root."
[[ -d "$root/.git" ]] || stop "clone first: git clone https://github.com/whiteyOnTheMoon/BlueDotAtlas.git ~/www/blueDotAtlas"
[[ "$(pwd -P)" == "$(cd "$root" && pwd -P)" ]] || stop "run inside ~/www/blueDotAtlas (cd ~/www/blueDotAtlas)."
case "$(git remote get-url origin)" in
  https://github.com/whiteyOnTheMoon/BlueDotAtlas|https://github.com/whiteyOnTheMoon/BlueDotAtlas.git) ;;
  *) stop "unexpected Git remote." ;;
esac
[[ "$(git branch --show-current)" == "main" ]] || stop "switch to main first (git switch main)."
git diff --quiet && git diff --cached --quiet || stop "tracked files are modified; nothing started."
for command in docker openssl stat; do
  command -v "$command" >/dev/null 2>&1 || stop "required command missing: $command"
done
docker compose version >/dev/null 2>&1 || stop "Docker Compose plugin missing."
docker info >/dev/null 2>&1 || stop "no Docker access (add your user to the docker group, then log in again)."
for file in .env .env.bda.db .env.bda.web .env.bda.tunnel.token .data/pgdata; do
  git check-ignore -q "$file" || stop "$file is not Git-ignored."
done

# --- 1. Private settings (created once, never overwritten) -------------------------
if [[ ! -e .env.bda.db && ! -e .env.bda.web ]]; then
  password="$(openssl rand -hex 32)"
  printf 'POSTGRES_DB=bluedotatlas\nPOSTGRES_USER=bluedotatlas\nPOSTGRES_PASSWORD=%s\n' \
    "$password" > .env.bda.db
  printf 'NODE_ENV=production\nDATABASE_URL=postgresql://bluedotatlas:%s@db:5432/bluedotatlas\nAPP_ORIGIN=https://studio.ap-pixels.com\n' \
    "$password" > .env.bda.web
  unset password
  echo "OK: private database settings created (random password, not printed)."
elif [[ ! -f .env.bda.db || ! -f .env.bda.web ]]; then
  stop "only one of .env.bda.db / .env.bda.web exists. Nothing overwritten."
else
  echo "OK: existing private database settings kept."
fi

if [[ ! -e .env.bda.tunnel.token ]]; then
  [[ -t 0 ]] || stop "interactive terminal required to enter the Cloudflare token."
  printf '%s' "Paste the token of the Cloudflare tunnel 'bluedotatlas' (input hidden): "
  IFS= read -r -s token
  printf '\n'
  if [[ -z "$token" || "$token" =~ [[:space:]] ]]; then
    unset token
    stop "token empty or contains spaces. Nothing started."
  fi
  printf '%s' "$token" > .env.bda.tunnel.token
  unset token
  echo "OK: tunnel token stored privately (value not printed)."
fi

for file in .env.bda.db .env.bda.web .env.bda.tunnel.token; do
  [[ -f "$file" && ! -L "$file" && -s "$file" ]] || stop "$file missing, empty or a symlink."
  [[ "$(stat -c %u "$file")" == "$(id -u)" ]] || stop "$file does not belong to you."
  [[ "$(stat -c %a "$file")" == "600" ]] || stop "$file must have permissions 600 (chmod 600 $file)."
done

# --- 2. Compose settings: plain `docker compose ps|logs|up -d` work in this folder ---
marker='# BlueDotAtlas setup-vps.sh (DEC-077)'
if [[ ! -e .env ]]; then
  {
    echo "$marker – no secrets in this file, only paths and settings."
    echo "COMPOSE_PROJECT_NAME=bluedotatlas"
    echo "COMPOSE_FILE=compose.yml:compose.cloudflare.yml"
    echo "COMPOSE_PROFILES=future-tunnel"
    echo "BDA_DB_ENV_FILE=$root/.env.bda.db"
    echo "BDA_WEB_ENV_FILE=$root/.env.bda.web"
    echo "# The worker profile stays disabled; Compose only needs a path to interpolate."
    echo "BDA_WORKER_ENV_FILE=$root/.env.bda.web"
    echo "BDA_TUNNEL_TOKEN_FILE=$root/.env.bda.tunnel.token"
    echo "BDA_TUNNEL_UID=$(id -u)"
    echo "BDA_TUNNEL_GID=$(id -g)"
    echo "BDA_CLOUDFLARED_IMAGE=cloudflare/cloudflared:2026.11.1"
  } > .env
  echo "OK: Compose settings written to .env."
elif [[ "$(head -n 1 .env)" == "$marker"* ]]; then
  echo "OK: existing Compose settings kept."
else
  stop ".env exists but was not created by this script. Nothing overwritten."
fi

# --- 3. Database folder inside the project -----------------------------------------
mkdir -p .data/pgdata
echo "OK: database folder .data/pgdata (inside the project)."

# --- 4. Check, build, start --------------------------------------------------------
echo "Checking the Compose configuration (no secret output)..."
docker compose config --quiet

echo "Building web and migration images (takes a few minutes the first time)..."
docker compose --profile maintenance build web migrate

echo "Starting database and website..."
docker compose up -d --no-build --wait --wait-timeout 180 db web

echo "Applying database migrations..."
docker compose --profile maintenance run --rm --no-deps migrate

echo "Starting the Cloudflare tunnel connector..."
docker compose up -d --no-build cloudflared

echo
echo "=== BlueDotAtlas status ==="
docker compose ps
echo
echo "DONE: https://studio.ap-pixels.com (route in Cloudflare: http://web:3000)"
echo "Administrator, renderer and media are separate next steps."
