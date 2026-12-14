#!/usr/bin/env bash
# Healthcheck serwera incommon (do crona/monitoringu).
#   ./scripts/healthcheck.sh [url]   # domyslnie $SERVER_URL albo localhost:3000
# Exit 0 = /health status ok; 1 = degraded/blad/brak odpowiedzi.
set -uo pipefail
cd "$(dirname "$0")/.."
if command -v node >/dev/null; then
  exec node scripts/healthcheck.mjs "${1:-}"
fi
# Fallback bez Node: curl + grep na status ok.
BASE="${1:-${SERVER_URL:-http://localhost:3000}}"
BODY="$(curl -fsS --max-time 8 "$BASE/health")" || { echo "healthcheck FAIL: $BASE/health nie odpowiada" >&2; exit 1; }
echo "healthcheck $BASE/health -> $BODY"
echo "$BODY" | grep -q '"status":"ok"' || { echo "healthcheck FAIL: status != ok" >&2; exit 1; }
