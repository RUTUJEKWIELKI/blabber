#!/bin/sh
# Linux, macOS or WSL2. No access to Incommon credentials or its database.
set -eu
cd "$(dirname "$0")"
umask 077
export PILOT_UID="$(id -u)" PILOT_GID="$(id -g)"

usage() { echo "Usage: ./pilot.sh {start|bound-start|cutover-start|account LOCALPART|check|stop|bound-stop|cutover-stop}" >&2; exit 2; }
compose() { docker compose -f compose.yaml "$@"; }

case "${1:-}" in
  start|bound-start|cutover-start)
    [ "$#" -eq 1 ] || usage
    [ "$PILOT_UID" != 0 ] || { echo "Run the pilot as a non-root user." >&2; exit 1; }
    # Docker 28 fixed the same-L2 exposure of localhost-published ports.
    docker_major=$(docker version --format '{{.Server.Version}}' | cut -d. -f1)
    case "$docker_major" in ''|*[!0-9]*) echo "Cannot verify the Docker Engine version." >&2; exit 1;; esac
    [ "$docker_major" -ge 28 ] || { echo "Docker Engine 28+ is required." >&2; exit 1; }
    if [ "$1" = cutover-start ]; then
      : "${PILOT_CUTOVER_UPSTREAM:?Set a private API address.}"
      python3 prepare-state.py --cutover
      python3 prepare-bound-state.py --cutover
      compose -f bound-compose.yaml -f cutover-compose.yaml config --quiet
      compose -f bound-compose.yaml -f cutover-compose.yaml up -d --remove-orphans --wait --wait-timeout 150
      python3 check-gateway.py
      exit
    fi
    python3 prepare-state.py
    if [ "$1" = bound-start ]; then
      python3 prepare-bound-state.py
      compose -f bound-compose.yaml config --quiet
      compose -f bound-compose.yaml up -d --remove-orphans --wait --wait-timeout 150
    else
      compose config --quiet
      compose up -d --remove-orphans --wait --wait-timeout 150
    fi
    python3 check-gateway.py
    ;;
  account)
    [ "$#" -eq 2 ] || usage
    case "$2" in ''|*[!a-z0-9_]*|_* ) echo "Use a simple lowercase test account name." >&2; exit 2;; esac
    [ -t 0 ] || { echo "Use an interactive terminal for the password prompt." >&2; exit 2; }
    compose exec synapse register_new_matrix_user --no-admin -u "$2" -c /etc/incommon-pilot/homeserver.yaml http://127.0.0.1:8008
    ;;
  check) [ "$#" -eq 1 ] || usage; python3 check-gateway.py;;
  cutover-stop)
    [ "$#" -eq 1 ] || usage
    export PILOT_CUTOVER_UPSTREAM="${PILOT_CUTOVER_UPSTREAM:-host.docker.internal:3000}"
    compose -f bound-compose.yaml -f cutover-compose.yaml down --remove-orphans
    ;;
  bound-stop) [ "$#" -eq 1 ] || usage; compose -f bound-compose.yaml down --remove-orphans;;
  stop) [ "$#" -eq 1 ] || usage; compose down --remove-orphans;;
  *) usage;;
esac
