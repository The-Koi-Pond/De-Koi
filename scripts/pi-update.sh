#!/usr/bin/env sh
set -eu

compose_file="${DE_KOI_PI_COMPOSE_FILE:-docker-compose.pi.yml}"
trusted_lan_file="${DE_KOI_PI_TRUSTED_LAN_COMPOSE_FILE:-docker-compose.pi.trusted-lan.yml}"
env_file="${DE_KOI_PI_ENV_FILE:-}"
url="${DE_KOI_PI_HEALTH_URL:-http://127.0.0.1:7860/health}"
extra_compose_files="${DE_KOI_PI_EXTRA_COMPOSE_FILES:-}"
trusted_lan=false

usage() {
  cat <<'EOF'
Usage: sh scripts/pi-update.sh [--trusted-lan]

Fast Raspberry Pi update using prebuilt ARM64 images.

Options:
  --trusted-lan   Add docker-compose.pi.trusted-lan.yml for home LAN/Tailscale use.
  --help          Show this help.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --trusted-lan)
      trusted_lan=true
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

set --
if [ -n "$env_file" ]; then
  set -- "$@" --env-file "$env_file"
fi
set -- "$@" -f "$compose_file"
if [ "$trusted_lan" = true ]; then
  set -- "$@" -f "$trusted_lan_file"
fi

local_compose_file="${DE_KOI_PI_LOCAL_COMPOSE_FILE:-docker-compose.pi.local.yml}"
if [ -n "$local_compose_file" ] && [ -f "$local_compose_file" ]; then
  set -- "$@" -f "$local_compose_file"
fi

old_ifs="$IFS"
IFS=","
for extra_compose_file in $extra_compose_files; do
  if [ -n "$extra_compose_file" ]; then
    set -- "$@" -f "$extra_compose_file"
  fi
done
IFS="$old_ifs"

echo "Preflight: checking current De-Koi Pi deployment before pulling images..."
DE_KOI_PI_CHECK_CURRENT_ONLY=1 node scripts/pi-image-guard.mjs

echo "Preflight: validating cached De-Koi Pi image batch before pulling images..."
DE_KOI_PI_ALLOW_MISSING_IMAGES=1 node scripts/pi-image-guard.mjs

previous_pi_image_ids="$(node scripts/pi-image-cleanup.mjs capture)"

echo "Pulling De-Koi prebuilt Pi images..."
docker compose "$@" pull
node scripts/pi-image-guard.mjs
docker compose "$@" up -d
docker compose "$@" ps

echo "Post-update: verifying the running De-Koi Pi image batch..."
DE_KOI_PI_CHECK_CURRENT_ONLY=1 node scripts/pi-image-guard.mjs

if command -v curl >/dev/null 2>&1; then
  healthy=false
  attempt=1
  while [ "$attempt" -le 15 ]; do
    if curl -fsSI "$url" >/dev/null; then
      healthy=true
      break
    fi
    attempt=$((attempt + 1))
    sleep 2
  done
  if [ "$healthy" != true ]; then
    echo "De-Koi failed health check at $url after 15 attempts. Previous Pi images were retained." >&2
    exit 1
  fi
  echo "De-Koi is reachable at $url"
  if ! node scripts/pi-image-cleanup.mjs cleanup "$previous_pi_image_ids"; then
    echo "WARNING: Previous Pi images were retained because exact cleanup could not be proven safe." >&2
  fi
else
  echo "curl is not installed; open $url to verify De-Koi. Previous Pi images were retained until health can be proven."
fi
