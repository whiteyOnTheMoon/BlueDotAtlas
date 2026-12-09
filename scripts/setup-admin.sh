#!/usr/bin/env bash
# BlueDotAtlas DEC-078: set (or replace) the single administrator on the VPS.
#
#   cd ~/www/blueDotAtlas && bash scripts/setup-admin.sh
#
# Asks for e-mail and password (hidden, twice). The password is hashed with scrypt inside
# the existing migrate image (never written to disk, never a command argument). Only the
# e-mail and the hash are stored in the private 0600 file .env.bda.web. Then ONLY the
# web container is recreated. Database, tunnel and other projects stay untouched.
set +x
set -euo pipefail
umask 077
export LC_ALL=C

stop() { echo "STOP: $*" >&2; exit 1; }

root="$HOME/www/blueDotAtlas"
[[ "$(id -u)" != "0" ]] || stop "run as your normal user (e.g. ap), not root."
[[ "$(pwd -P)" == "$(cd "$root" 2>/dev/null && pwd -P)" ]] || stop "run inside ~/www/blueDotAtlas (cd ~/www/blueDotAtlas)."
[[ -t 0 ]] || stop "interactive terminal required (password input is hidden)."
file=.env.bda.web
[[ -f "$file" && ! -L "$file" && -s "$file" ]] || stop "$file missing; run scripts/setup-vps.sh first."
[[ "$(stat -c %u "$file")" == "$(id -u)" && "$(stat -c %a "$file")" == "600" ]] ||
  stop "$file must belong to you with permissions 600."
git check-ignore -q "$file" || stop "$file is not Git-ignored."
[[ "$(head -n 1 .env 2>/dev/null)" == "# BlueDotAtlas setup-vps.sh"* ]] || stop ".env from scripts/setup-vps.sh missing."
docker image inspect bluedotatlas-migrate:latest >/dev/null 2>&1 ||
  stop "migrate image missing; run scripts/setup-vps.sh first."

if grep -Eq '^BDA_ADMIN_(EMAIL|PASSWORD_HASH)=' "$file"; then
  read -r -p "An administrator is already configured. Replace it? [y/N] " answer
  [[ "$answer" == "y" || "$answer" == "Y" ]] || stop "nothing changed."
fi

read -r -p "Admin e-mail: " email
[[ "$email" =~ ^[^[:space:]@\'\"]+@[^[:space:]@\'\"]+\.[^[:space:]@\'\"]+$ && ${#email} -le 254 ]] ||
  stop "that does not look like an e-mail address. Nothing changed."
read -r -s -p "Admin password (12+ characters, hidden): " password; printf '\n'
read -r -s -p "Repeat password: " repeat; printf '\n'
if [[ "$password" != "$repeat" ]]; then unset password repeat; stop "passwords differ. Nothing changed."; fi
unset repeat
if (( ${#password} < 12 || ${#password} > 256 )); then unset password; stop "password must be 12-256 characters. Nothing changed."; fi

echo "Hashing the password (scrypt, a few seconds)..."
hash="$(printf '%s' "$password" | docker compose --profile maintenance run --rm --no-deps -T \
  migrate node packages/db/scripts/hash-admin-password.mjs)" || { unset password; stop "hashing failed. Nothing changed."; }
unset password
[[ "$hash" == scrypt\$* && "$hash" != *"'"* && "$hash" != *[[:space:]]* ]] || stop "unexpected hash format. Nothing changed."

tmp="$(mktemp "$root/.env.bda.web.XXXXXX")"
grep -Ev '^BDA_ADMIN_(EMAIL|PASSWORD_HASH)=' "$file" > "$tmp" || true
# Single quotes: Compose must not interpolate the $ signs of the scrypt hash.
printf "BDA_ADMIN_EMAIL=%s\nBDA_ADMIN_PASSWORD_HASH='%s'\n" "$email" "$hash" >> "$tmp"
unset hash
chmod 600 "$tmp"
mv "$tmp" "$file"
echo "OK: administrator stored in $file (hash only, value not printed)."

echo "Restarting only the website container..."
docker compose up -d --no-build --no-deps --force-recreate --wait --wait-timeout 120 web
echo
echo "DONE: sign in at https://studio.ap-pixels.com/admin/login with $email"
