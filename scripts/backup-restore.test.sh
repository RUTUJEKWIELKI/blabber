#!/usr/bin/env bash
# Offline wrapper regression checks. Never contact PostgreSQL or Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
unset RESTORE_YES BACKUP_DIR BACKUP_RETENTION_DAYS BACKUP_MODE ENV_FILE COMPOSE_FILE
export PATH="$tmp:$PATH" RECORD="$tmp/restore.args" DATABASE_URL=fixture
cat > "$tmp/date" <<'MOCK'
#!/usr/bin/env bash
echo 20000101T000000Z
MOCK
cat > "$tmp/pg_dump" <<'MOCK'
#!/usr/bin/env bash
set -eu
for arg in "$@"; do
  if [[ $arg == --file=* ]]; then exec > "${arg#--file=}"; fi
done
printf 'fixture'
exit "${FAIL_DUMP:-0}"
MOCK
cat > "$tmp/pg_restore" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$RECORD"
if [[ $BACKUP_MODE == docker ]]; then
  [[ $(cat) == fixture ]]
else
  [[ $(cat "${!#}") == fixture ]]
fi
MOCK
cat > "$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
while [[ "$1" != postgres ]]; do shift; done
shift
exec "$@"
MOCK
chmod +x "$tmp"/{pg_dump,pg_restore,docker,date}

reject() {
  if "$@" >"$tmp/error-log" 2>&1; then
    echo "Expected failure: $*" >&2
    exit 1
  fi
}
for mode in host docker; do
  export BACKUP_MODE=$mode
  out="$tmp/$mode backup"
  umask 022
  bash scripts/backup.sh "$out"
  bash scripts/backup.sh "$out"
  archives=("$out"/*.dump)
  [[ ${#archives[@]} == 2 ]]
  dump=${archives[0]}
  [[ -s $dump.sha256 && $(ls -ld "$dump" | cut -c 1-10) == -rw------- ]]
  FAIL_DUMP=1 reject bash scripts/backup.sh "$out"
  [[ $(find "$out" -type f | wc -l) == 4 ]]
  [[ $(find "$out" -mindepth 1 -type d | wc -l) == 0 ]]
  rm -f -- "$RECORD"
  reject bash scripts/restore.sh "$dump" <<<no
  export RESTORE_YES=1
  reject env ENV_FILE="$tmp/missing" bash scripts/restore.sh "$dump"
  reject env BACKUP_MODE=invalid bash scripts/restore.sh "$dump"
  # A sidecar can point to an intact *different* archive in the same folder.
  printf damaged > "$out/other.dump"
  reject bash scripts/restore.sh "$out/other.dump"
  cp "$dump.sha256" "$out/other.dump.sha256"
  reject bash scripts/restore.sh "$out/other.dump"
  [[ ! -e $RECORD ]]
  bash scripts/restore.sh "$dump"
  for flag in --single-transaction --exit-on-error --clean --if-exists; do
    grep -qx -- "$flag" "$RECORD"
  done
  unset RESTORE_YES
done
echo 'Backup and restore wrapper checks passed.'
