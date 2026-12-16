#!/usr/bin/env bash
# Verify all migrations against a clean database. Requires Docker and pnpm.
# Usage: [KEEP=1] ./scripts/verify-migrations.sh
#
# Start PostgreSQL only. Create an isolated, disposable database instead of
# running prisma migrate reset against DATABASE_URL. Apply the baseline and
# migrations, check migration status, then run the static migration audit.
set -euo pipefail
cd "$(dirname "$0")/.."

POSTGRES_USER="${POSTGRES_USER:-blabber}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-blabber-dev-password}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
VERIFY_DB="${VERIFY_DB:-blabber_migrations_verify}"

# This script drops and recreates VERIFY_DB. Require an explicit test suffix
# to guard against a misconfigured production database name.
case "$VERIFY_DB" in
  *_verify|*_test) ;;
  *)
    echo "ERROR: refusing to proceed. VERIFY_DB='$VERIFY_DB' must end in _verify or _test." >&2
    exit 1
    ;;
esac

docker compose up -d postgres
echo "Waiting for PostgreSQL (user: $POSTGRES_USER)..."
ready=0
for _ in $(seq 1 30); do
  if docker compose exec -T postgres pg_isready -U "$POSTGRES_USER" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  echo "ERROR: PostgreSQL did not respond within 60 seconds." >&2
  docker compose logs --tail=50 postgres >&2 || true
  exit 1
fi

psql_admin() {
  docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 "$@"
}

echo "Creating an empty database: $VERIFY_DB..."
psql_admin -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);"
psql_admin -c "CREATE DATABASE \"$VERIFY_DB\";"

export DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${VERIFY_DB}?schema=public"

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo "KEEP=1: keeping database $VERIFY_DB for inspection."
  else
    psql_admin -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);" >/dev/null
    echo "Removed database $VERIFY_DB."
  fi
}
trap cleanup EXIT

pnpm run db:generate
(cd packages/db && pnpm exec prisma migrate deploy)
(cd packages/db && pnpm exec prisma migrate status)
node scripts/audit-migrations.mjs
# Exercise the exact migration against absent, populated and empty legacy
# columns. A temporary table shadows public.session only in this connection.
cleanup_sql=packages/db/prisma/migrations/20261217030000_cleanup_session_impersonation/migration.sql
{
  cat <<'SQL'
BEGIN;
CREATE TEMP TABLE "session" (id text PRIMARY KEY);
INSERT INTO "session" VALUES ('test-session');
SQL
  cat "$cleanup_sql"
  cat <<'SQL'
ALTER TABLE "session" ADD COLUMN "impersonatedBy" text;
UPDATE "session" SET "impersonatedBy" = 'test-admin';
SQL
  cat "$cleanup_sql"
  cat <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM "session" WHERE "impersonatedBy" = 'test-admin') THEN
    RAISE EXCEPTION 'Legacy session metadata lost';
  END IF;
END $$;
UPDATE "session" SET "impersonatedBy" = NULL;
SQL
  cat "$cleanup_sql"
  cat <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = '"session"'::regclass
             AND attname = 'impersonatedBy' AND NOT attisdropped)
     OR NOT EXISTS (SELECT FROM "session" WHERE id = 'test-session') THEN
    RAISE EXCEPTION 'Session cleanup failed';
  END IF;
END $$;
ROLLBACK;
SQL
} | docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
  psql -X -U "$POSTGRES_USER" -d "$VERIFY_DB" -v ON_ERROR_STOP=1
echo "OK: applied all migrations to the empty database $VERIFY_DB."
