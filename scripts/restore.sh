#!/usr/bin/env bash
# Restore an incommon backup made by scripts/backup.sh (docs/deployment.md).
#   DATABASE_URL=postgres://... bash scripts/restore.sh backups/incommon-<stamp>.dump
#   BACKUP_MODE=docker ENV_FILE=.env.production bash scripts/restore.sh <dump-file>
#
# DESTRUCTIVE: drops and recreates objects in the target database.
# Verify the archive and restore into a separate, disposable database first.
set -euo pipefail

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

DUMP="${1:-}"
if [[ ! -s $DUMP || ! -f $DUMP ]]; then
  echo "usage: DATABASE_URL=... bash scripts/restore.sh <dump-file>" >&2
  exit 1
fi

# Hash this archive, not whichever filename a copied sidecar refers to.
# This detects accidental damage; obtain both files from trusted storage.
if [[ ! -f $DUMP.sha256 ]]; then
  echo "Missing checksum: $DUMP.sha256" >&2
  exit 1
fi
if command -v sha256sum >/dev/null; then
  actual=$(sha256sum < "$DUMP")
else
  actual=$(shasum -a 256 < "$DUMP")
fi
read -r expected _ < "$DUMP.sha256"
if [[ ! $expected =~ ^[0-9a-f]{64}$ || ${actual%% *} != "$expected" ]]; then
  echo "Checksum mismatch for $DUMP" >&2
  exit 1
fi

echo "Restoring $DUMP in $BACKUP_MODE mode (existing objects will be dropped)."
if [[ ${RESTORE_YES:-} != 1 ]]; then
  printf 'Type RESTORE to continue: '
  read -r answer
  [[ $answer == RESTORE ]] || { echo "aborted"; exit 1; }
fi

# Include cleanup in the same transaction. An error after DROP must
# leave existing objects intact, not a partially overwritten database.
flags=(--single-transaction --exit-on-error --clean --if-exists --no-owner --no-privileges)
if [[ $BACKUP_MODE == docker ]]; then
  docker compose -f "$COMPOSE_FILE" --env-file "${ENV_FILE:-.env.production}" exec -T postgres \
    pg_restore "${flags[@]}" -U "${POSTGRES_USER:-incommon}" -d "${POSTGRES_DB:-incommon}" < "$DUMP"
else
  pg_restore "${flags[@]}" --dbname="$DATABASE_URL" "$DUMP"
fi
echo "restore complete"
