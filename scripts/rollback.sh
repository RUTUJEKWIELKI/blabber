#!/usr/bin/env bash
# incommon — rollback kodu do poprzedniego commita/taga (RC1).
#
#   ./scripts/rollback.sh <git-ref>                 # tylko kod (zalecane)
#   ./scripts/rollback.sh <git-ref> --db-dump=backups/incommon-....dump
#                                                   # + restore bazy (OSTATECZNOSC)
#
# Zasada (docs/deployment.md): najpierw kod. Migracje sa addytywne, wiec
# starszy kod zwykle dziala na nowszym schemacie. Restore bazy traci dane
# zapisane po backupie — wymaga jawnej flagi i potwierdzenia w restore.sh.
set -euo pipefail
cd "$(dirname "$0")/.."

REF="${1:-}"
DB_DUMP=""
for arg in "${@:2}"; do
  case "$arg" in
    --db-dump=*) DB_DUMP="${arg#--db-dump=}" ;;
    *) echo "Nieznana opcja: $arg" >&2; exit 2 ;;
  esac
done
[ -n "$REF" ] || { echo "Uzycie: ./scripts/rollback.sh <git-ref> [--db-dump=plik.dump]" >&2; exit 2; }

command -v git >/dev/null || { echo "BLAD: brak git" >&2; exit 1; }
git rev-parse --verify "$REF^{commit}" >/dev/null 2>&1 || { echo "BLAD: ref '$REF' nie istnieje" >&2; exit 1; }
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "BLAD: masz niezacommitowane zmiany w sledzonych plikach. Zacommituj albo schowaj (git stash) przed rollbackiem." >&2
  exit 1
fi

CURRENT="$(git rev-parse --short HEAD)"
TARGET="$(git rev-parse --short "$REF")"
echo "Rollback: $CURRENT -> $TARGET ($REF)"
if [ -n "$DB_DUMP" ]; then
  echo "UWAGA: restore bazy z $DB_DUMP — dane zapisane po tym backupie ZOSTANA UTRACONE."
fi
printf 'Wpisz ROLLBACK aby kontynuowac: '
read -r answer
[ "$answer" = "ROLLBACK" ] || { echo "Przerwano."; exit 1; }

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-.env.production}"
dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

echo "== Backup stanu przed rollbackiem =="
if dc ps --status running postgres 2>/dev/null | grep -q postgres; then
  ENV_FILE="$ENV_FILE" COMPOSE_FILE="$COMPOSE_FILE" BACKUP_MODE=docker ./scripts/backup.sh || \
    echo "UWAGA: backup przed rollbackiem nie powiodl sie — kontynuuje tylko kod." >&2
fi

echo "== Checkout $REF =="
git checkout "$REF"

if [ -n "$DB_DUMP" ]; then
  echo "== Stop aplikacji + restore bazy =="
  dc stop server web caddy 2>/dev/null || dc stop server web
  ENV_FILE="$ENV_FILE" COMPOSE_FILE="$COMPOSE_FILE" BACKUP_MODE=docker ./scripts/restore.sh "$DB_DUMP"
fi

echo "== Rebuild i start =="
# deploy.sh robi env-check, build, migracje (addytywne) i healthcheck.
./scripts/deploy.sh --skip-backup

echo "Rollback zakonczony: $(git rev-parse --short HEAD). Zapisz przyczyne i zakres ewentualnej utraty danych."
