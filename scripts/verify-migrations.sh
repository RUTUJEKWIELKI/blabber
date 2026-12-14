#!/usr/bin/env bash
# Weryfikacja migracji na CZYSTEJ bazie (wymaga Dockera i pnpm).
# Użycie: ./scripts/verify-migrations.sh [KEEP=1]
#
# Beta 1 poprawki względem pierwszej wersji:
#   - poprawny domyślny użytkownik Postgresa z compose (blabber, nie incommon),
#   - tylko usługa postgres (migracje nie potrzebują redis/minio/livekit),
#   - osobna, jednorazowa baza *_verify tworzona i kasowana przez skrypt
#     zamiast destrukcyjnego `prisma migrate reset` na bazie z DATABASE_URL,
#   - `prisma migrate deploy` od zera (baseline + wszystkie migracje),
#     potem `migrate status` i statyczny audyt scripts/audit-migrations.mjs,
#   - twardy timeout oczekiwania na Postgresa z kodem błędu.
set -euo pipefail
cd "$(dirname "$0")/.."

POSTGRES_USER="${POSTGRES_USER:-blabber}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-blabber-dev-password}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
VERIFY_DB="${VERIFY_DB:-blabber_migrations_verify}"

# Guard: skrypt kasuje i tworzy bazę VERIFY_DB — nazwa musi być jawnie
# testowa, żeby nigdy nie trafić w bazę produkcyjną przez pomyłkę w env.
case "$VERIFY_DB" in
  *_verify|*_test) ;;
  *)
    echo "BŁĄD: VERIFY_DB='$VERIFY_DB' nie kończy się na _verify/_test — odmawiam." >&2
    exit 1
    ;;
esac

docker compose up -d postgres
echo "Czekam na Postgresa (użytkownik: $POSTGRES_USER)..."
ready=0
for _ in $(seq 1 30); do
  if docker compose exec -T postgres pg_isready -U "$POSTGRES_USER" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  echo "BŁĄD: Postgres nie odpowiada po 60 s." >&2
  docker compose logs --tail=50 postgres >&2 || true
  exit 1
fi

psql_admin() {
  docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 "$@"
}

echo "Tworzę czystą bazę $VERIFY_DB..."
psql_admin -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);"
psql_admin -c "CREATE DATABASE \"$VERIFY_DB\";"

export DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${VERIFY_DB}?schema=public"

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo "KEEP=1: baza $VERIFY_DB zostaje do inspekcji."
  else
    psql_admin -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\" WITH (FORCE);" >/dev/null
    echo "Baza $VERIFY_DB usunięta."
  fi
}
trap cleanup EXIT

pnpm run db:generate
(cd packages/db && pnpm exec prisma migrate deploy)
(cd packages/db && pnpm exec prisma migrate status)
node scripts/audit-migrations.mjs
echo "OK: wszystkie migracje zastosowane na czystej bazie $VERIFY_DB."
