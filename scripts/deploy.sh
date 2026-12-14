#!/usr/bin/env bash
# incommon — deploy produkcyjny/beta na VPS (RC1).
#
#   ./scripts/deploy.sh             # env-check, backup, build, migracje, start, health
#   ./scripts/deploy.sh --no-caddy  # bez profilu Caddy (wlasny reverse proxy)
#   ./scripts/deploy.sh --skip-backup
#
# Wymaga: docker + compose v2, node (env-check), uzupelnione .env.production
# oraz apps/server/.env i apps/web/.env (./scripts/setup.sh).
# Migracje ida JEDNORAZOWYM kontenerem serwera (prisma migrate deploy),
# baza nie ma portu na hoscie. Przed migracjami robi backup, jesli baza dziala.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-.env.production}"
PROFILE_ARGS=(--profile caddy)
SKIP_BACKUP=0
for arg in "$@"; do
  case "$arg" in
    --no-caddy) PROFILE_ARGS=() ;;
    --skip-backup) SKIP_BACKUP=1 ;;
    *) echo "Nieznana opcja: $arg" >&2; exit 2 ;;
  esac
done

dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

command -v docker >/dev/null || { echo "BLAD: brak docker w PATH" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "BLAD: brak pluginu docker compose v2" >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "BLAD: brak $ENV_FILE — uruchom ./scripts/setup.sh" >&2; exit 1; }
for f in apps/server/.env apps/web/.env; do
  [ -f "$f" ] || { echo "BLAD: brak $f (BuildKit secret) — uruchom ./scripts/setup.sh" >&2; exit 1; }
done

echo "== Walidacja env (odmawia dev sekretow) =="
if command -v node >/dev/null; then
  node scripts/env-check.mjs --production --file="$ENV_FILE"
else
  echo "UWAGA: brak Node — pomijam env-check. Compose i tak odmowi startu bez wymaganych zmiennych." >&2
fi

echo "== Backup przed deployem =="
if [ "$SKIP_BACKUP" = "1" ]; then
  echo "Pominiety (--skip-backup) — swiadoma decyzja operatora."
elif dc ps --status running postgres 2>/dev/null | grep -q postgres; then
  ENV_FILE="$ENV_FILE" COMPOSE_FILE="$COMPOSE_FILE" BACKUP_MODE=docker ./scripts/backup.sh
else
  echo "Baza jeszcze nie dziala (pierwszy deploy?) — backup pominiety."
fi

echo "== Build obrazow =="
dc "${PROFILE_ARGS[@]}" build

echo "== Start infrastruktury =="
dc up -d postgres redis minio minio-init coturn livekit

echo "== Migracje (prisma migrate deploy w jednorazowym kontenerze) =="
# Obraz serwera zawiera cale repo; prisma jest w packages/db/node_modules/.bin.
dc run --rm --no-deps server sh -c 'cd /app/packages/db && ./node_modules/.bin/prisma migrate deploy'

echo "== Start aplikacji =="
dc "${PROFILE_ARGS[@]}" up -d

echo "== Healthcheck =="
SERVER_PORT_VALUE="$(grep -E '^SERVER_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
HEALTH_URL="http://127.0.0.1:${SERVER_PORT_VALUE:-3000}"
ok=0
for _ in $(seq 1 30); do
  if ./scripts/healthcheck.sh "$HEALTH_URL" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ "$ok" != "1" ]; then
  echo "BLAD: /health nie odpowiada ok po 90 s. Logi:" >&2
  dc logs --tail=50 server >&2 || true
  echo "Rollback: ./scripts/rollback.sh <poprzedni-commit>" >&2
  exit 1
fi
./scripts/healthcheck.sh "$HEALTH_URL"

echo
echo "Deploy zakonczony. Stan uslug:"
dc "${PROFILE_ARGS[@]}" ps
echo "Nastepne: zaloguj sie kontem admina, sprawdz panel Beta, zapros testerow (docs/START-HERE.md)."
