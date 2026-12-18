#!/usr/bin/env bash
# incommon database backup (docs/deployment.md).
#   DATABASE_URL=postgres://... bash scripts/backup.sh [output-dir]
#   BACKUP_MODE=docker ENV_FILE=.env.production bash scripts/backup.sh
# Store the dump encrypted and outside the repo. It contains all user data.
set -euo pipefail

# Load only an explicitly selected, trusted shell file. Never silently
# fall back to another database if the requested configuration is missing.
if [[ -n ${ENV_FILE:-} ]]; then
  [[ $ENV_FILE = /* ]] || ENV_FILE="./$ENV_FILE"
  set -a; . "$ENV_FILE"; set +a
fi
BACKUP_MODE="${BACKUP_MODE:-host}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.production.yml}"
case "$BACKUP_MODE" in
  host) : "${DATABASE_URL:?DATABASE_URL is not set}" ;;
  docker) ;;
  *) echo "Expected BACKUP_MODE=host or docker" >&2; exit 1 ;;
esac
if command -v sha256sum >/dev/null; then
  hash=(sha256sum)
elif command -v shasum >/dev/null; then
  hash=(shasum -a 256)
else
  echo "Install sha256sum or shasum to verify backups" >&2
  exit 1
fi

# Stage privately on the same filesystem. The random suffix prevents two
# backups in the same second from sharing a file, even on a failed retry.
umask 077
OUT_DIR="${1:-${BACKUP_DIR:-./backups}}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
stage=$(mktemp -d "$OUT_DIR/.incommon-$STAMP.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
base=$(basename "$stage")
name="${base#.}.dump"
OUT="$OUT_DIR/$name"

if [[ $BACKUP_MODE == docker ]]; then
  docker compose -f "$COMPOSE_FILE" --env-file "${ENV_FILE:-.env.production}" exec -T postgres \
    pg_dump --format=custom --no-owner --no-privileges \
    -U "${POSTGRES_USER:-incommon}" -d "${POSTGRES_DB:-incommon}" > "$stage/$name"
else
  pg_dump --format=custom --no-owner --no-privileges --file="$stage/$name" "$DATABASE_URL"
fi
[[ -s $stage/$name ]] || { echo "Empty backup; check the database logs" >&2; exit 1; }

# Publish the archive last. Incomplete dumps never match the backup glob.
(cd "$stage" && "${hash[@]}" "$name" > "$name.sha256")
mv "$stage/$name.sha256" "$OUT.sha256"
mv "$stage/$name" "$OUT"

# Only expire this backup directory, not separately managed subdirectories.
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
find "$OUT_DIR" -maxdepth 1 -type f -name 'incommon-*.dump' -mtime "+$RETENTION" -delete
find "$OUT_DIR" -maxdepth 1 -type f -name 'incommon-*.dump.sha256' -mtime "+$RETENTION" -delete

echo "backup written: $OUT ($(du -h "$OUT" | cut -f1))"
