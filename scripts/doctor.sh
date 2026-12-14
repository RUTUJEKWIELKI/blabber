#!/usr/bin/env bash
# Diagnostyka incommon: narzedzia, env (bez sekretow), uslugi.
#   ./scripts/doctor.sh [--production] [--url=https://api.example.com]
set -uo pipefail
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "BLAD: doctor wymaga Node >= 20" >&2; exit 1; }
exec node scripts/doctor.mjs "$@"
