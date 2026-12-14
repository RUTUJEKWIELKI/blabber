#!/usr/bin/env bash
# Restore an incommon backup made by scripts/backup.sh (docs/deployment.md).
#
# Usage:
#   DATABASE_URL=postgres://... scripts/restore.sh backups/incommon-<stamp>.dump
#
# DESTRUCTIVE: drops and recreates objects in the target database
# (--clean --if-exists). Point DATABASE_URL at a scratch/staging database
# first to test a backup; only restore over production during an incident,
# with the app stopped. Requires pg_restore (postgresql-client).
set -euo pipefail

# RC1: tryb docker (jak backup.sh):
#   BACKUP_MODE=docker ENV_FILE=.env.production ./scripts/restore.sh plik.dump
if [ -n "${ENV_FILE:-}" ] && [ -f "$ENV_FILE" ]; then
  set -a; . "./$ENV_FILE"; set +a
fi
BACKUP_MODE="${BACKUP_MODE:-host}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.production.yml}"

DUMP="${1:-}"
if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "usage: DATABASE_URL=... scripts/restore.sh <dump-file>" >&2
  exit 1
fi
if [ "$BACKUP_MODE" != "docker" ] && [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set" >&2
  exit 1
fi
if [ "$BACKUP_MODE" != "docker" ]; then
  command -v pg_restore >/dev/null || { echo "pg_restore not found (install postgresql-client)" >&2; exit 1; }
fi

# Verify the checksum when present.
if [ -f "$DUMP.sha256" ]; then
  (cd "$(dirname "$DUMP")" && (sha256sum -c "$(basename "$DUMP").sha256" 2>/dev/null || shasum -a 256 -c "$(basename "$DUMP").sha256"))
fi

echo "Restoring $DUMP into the DATABASE_URL database (existing objects will be dropped)."
if [ "${RESTORE_YES:-}" != "1" ]; then
  printf 'Type RESTORE to continue: '
  read -r answer
  [ "$answer" = "RESTORE" ] || { echo "aborted"; exit 1; }
fi

if [ "$BACKUP_MODE" = "docker" ]; then
  docker compose -f "$COMPOSE_FILE" --env-file "${ENV_FILE:-.env.production}" exec -T postgres \
    pg_restore --clean --if-exists --no-owner --no-privileges \
    -U "${POSTGRES_USER:-incommon}" -d "${POSTGRES_DB:-incommon}" < "$DUMP"
else
  pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DATABASE_URL" "$DUMP"
fi
echo "restore complete"
