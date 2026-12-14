#!/usr/bin/env bash
# incommon database backup (Etap Beta 7, docs/deployment.md).
#
# Usage:
#   DATABASE_URL=postgres://... scripts/backup.sh [output-dir]
#
# Writes a timestamped custom-format pg_dump (restorable with pg_restore,
# see scripts/restore.sh) plus a .sha256 checksum. Requires pg_dump on
# PATH (postgresql-client). The dump contains ALL user data — store it
# encrypted / access-controlled, never in the repo.
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set" >&2
  exit 1
fi
command -v pg_dump >/dev/null || { echo "pg_dump not found (install postgresql-client)" >&2; exit 1; }

OUT_DIR="${1:-${BACKUP_DIR:-./backups}}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/incommon-$STAMP.dump"

# --format=custom: compressed, selective restore. --no-owner/--no-privileges:
# restore works under a different role (staging, new host).
pg_dump --format=custom --no-owner --no-privileges --file="$OUT" "$DATABASE_URL"

if command -v sha256sum >/dev/null; then
  (cd "$OUT_DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
elif command -v shasum >/dev/null; then
  (cd "$OUT_DIR" && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256")
fi

# Retention: delete dumps older than BACKUP_RETENTION_DAYS (default 14).
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
find "$OUT_DIR" -name 'incommon-*.dump' -mtime "+$RETENTION" -delete
find "$OUT_DIR" -name 'incommon-*.dump.sha256' -mtime "+$RETENTION" -delete

echo "backup written: $OUT ($(du -h "$OUT" | cut -f1))"
