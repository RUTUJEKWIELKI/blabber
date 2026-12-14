#!/usr/bin/env bash
# incommon — przygotowanie serwera produkcyjnego/bety (RC1).
# Tworzy .env.production z przykładu (bez nadpisywania) i pliki env
# aplikacji potrzebne do buildu (BuildKit secrets). Sekretów NIE generuje
# za Ciebie — uzupełniasz je ręcznie, potem env-check je zweryfikuje.
#
#   ./scripts/setup.sh              # produkcja/beta na VPS
#   ./scripts/setup.sh --local      # lokalny dev (= pnpm setup:local)
#   ./scripts/setup.sh --sync-env   # nadpisz apps/*/.env z .env.production
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--local" ]; then
  command -v node >/dev/null || { echo "BŁĄD: brak Node >= 20 w PATH" >&2; exit 1; }
  exec node scripts/setup-local.mjs "${@:2}"
fi

echo "== Kontrola narzędzi =="
command -v docker >/dev/null && echo "docker: $(docker --version)" || echo "UWAGA: brak docker w PATH — zainstaluj Docker Engine + plugin compose"
docker compose version >/dev/null 2>&1 && echo "docker compose: $(docker compose version --short)" || echo "UWAGA: brak pluginu docker compose v2"
command -v node >/dev/null && echo "node: $(node --version)" || echo "UWAGA: brak Node (potrzebny do env-check/doctor; aplikacja działa w kontenerach)"
command -v openssl >/dev/null && echo "openssl: obecny (generowanie sekretów: openssl rand -base64 32)" || true

echo
echo "== Pliki env =="
if [ -f .env.production ]; then
  echo ".env.production istnieje (nie nadpisuję)"
else
  cp .env.production.example .env.production
  chmod 600 .env.production
  echo "Utworzono .env.production z przykładu (chmod 600). UZUPEŁNIJ wszystkie ZMIEN_MNIE i domeny."
fi

# BuildKit secrets w compose wskazują apps/web/.env i apps/server/.env.
for app_env in apps/server/.env apps/web/.env; do
  if [ -f "$app_env" ] && [ "${1:-}" != "--sync-env" ]; then
    echo "$app_env istnieje (nie nadpisuję; --sync-env wymusza kopię z .env.production)"
  else
    cp .env.production "$app_env"
    chmod 600 "$app_env"
    echo "Skopiowano .env.production -> $app_env"
  fi
done

cat <<'EOF'

Następne kroki:
  1. Edytuj .env.production: domeny, sekrety (openssl rand -base64 32),
     ADMIN_EMAILS, SMTP, TURN_EXTERNAL_IP. Potem: ./scripts/setup.sh --sync-env
  2. node scripts/env-check.mjs --production
  3. DNS: app/api/live/files/turn.twojadomena.pl -> ten serwer.
     Firewall: 80, 443, 3478 udp+tcp, 5349 tcp, 7881 tcp,
     UDP 50000-50100 (LiveKit), UDP 49152-49252 (coturn relay).
  4. ./scripts/deploy.sh
  5. Zarejestruj konto z ADMIN_EMAILS, włącz kody bety w panelu admina.
Pełna instrukcja: docs/START-HERE.md
EOF
