#!/usr/bin/env bash
# Disposable native MLS browser acceptance. Does not connect to hosted services.
set -euo pipefail
[[ "${NATIVE_MLS_LOCAL_SMOKE:-}" == 1 && -z "${DEBUG:-}" && -z "${PWDEBUG:-}" ]] || {
  echo 'Set NATIVE_MLS_LOCAL_SMOKE=1; do not enable debug logging.' >&2; exit 1;
}
script="$(realpath "$0")"
# Strip inherited cloud credentials, then also guard the internal re-entry argument.
if [[ "${1:-}" != --fixture-clean-environment ]]; then
  exec env -i PATH="$PATH" NATIVE_MLS_LOCAL_SMOKE=1 NATIVE_MLS_LOCAL_HTTPS_SMOKE="${NATIVE_MLS_LOCAL_HTTPS_SMOKE:-}" NATIVE_MLS_LOCAL_WIDE16_SMOKE="${NATIVE_MLS_LOCAL_WIDE16_SMOKE:-}" NATIVE_MLS_LOCAL_RESTART_SMOKE="${NATIVE_MLS_LOCAL_RESTART_SMOKE:-}" NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE="${NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE:-}" NATIVE_MLS_LOCAL_GROUP_SMOKE="${NATIVE_MLS_LOCAL_GROUP_SMOKE:-}" NATIVE_MLS_LOCAL_CUTOVER_SMOKE="${NATIVE_MLS_LOCAL_CUTOVER_SMOKE:-}" NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY="${NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY:-}" NATIVE_MLS_LOCAL_REQUIRED_SMOKE="${NATIVE_MLS_LOCAL_REQUIRED_SMOKE:-}" NATIVE_MLS_LOCAL_EXISTING_SMOKE="${NATIVE_MLS_LOCAL_EXISTING_SMOKE:-}" NATIVE_MLS_LOCAL_ARCHIVE_SMOKE="${NATIVE_MLS_LOCAL_ARCHIVE_SMOKE:-}" \
    NATIVE_MLS_PG_BIN_DIR="${NATIVE_MLS_PG_BIN_DIR:-}" NATIVE_MLS_PG_LIB_DIR="${NATIVE_MLS_PG_LIB_DIR:-}" \
    NATIVE_MLS_POSTGRES_MODULE="${NATIVE_MLS_POSTGRES_MODULE:-}" NATIVE_MLS_CHROMIUM_PATH="${NATIVE_MLS_CHROMIUM_PATH:-}" \
    NATIVE_MLS_SCREENSHOT_DIR="${NATIVE_MLS_SCREENSHOT_DIR:-}" bash "$script" --fixture-clean-environment
fi
shift
while IFS= read -r name; do
  case "$name" in PATH|NATIVE_MLS_LOCAL_SMOKE|NATIVE_MLS_LOCAL_HTTPS_SMOKE|NATIVE_MLS_LOCAL_WIDE16_SMOKE|NATIVE_MLS_LOCAL_RESTART_SMOKE|NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE|NATIVE_MLS_LOCAL_GROUP_SMOKE|NATIVE_MLS_LOCAL_CUTOVER_SMOKE|NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY|NATIVE_MLS_LOCAL_REQUIRED_SMOKE|NATIVE_MLS_LOCAL_EXISTING_SMOKE|NATIVE_MLS_LOCAL_ARCHIVE_SMOKE|NATIVE_MLS_PG_BIN_DIR|NATIVE_MLS_PG_LIB_DIR|NATIVE_MLS_POSTGRES_MODULE|NATIVE_MLS_CHROMIUM_PATH|NATIVE_MLS_SCREENSHOT_DIR|PWD|OLDPWD|SHLVL|_) ;;
    *) unset "$name" ;;
  esac
done < <(compgen -e)
cd "$(dirname "$script")/.."
[[ "$#" == 0 ]] || { echo 'Configure this fixture using documented environment variables only.' >&2; exit 1; }
modes=0
for mode in "${NATIVE_MLS_LOCAL_RESTART_SMOKE:-}" "${NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE:-}" "${NATIVE_MLS_LOCAL_GROUP_SMOKE:-}" "${NATIVE_MLS_LOCAL_CUTOVER_SMOKE:-}" "${NATIVE_MLS_LOCAL_REQUIRED_SMOKE:-}" "${NATIVE_MLS_LOCAL_EXISTING_SMOKE:-}" "${NATIVE_MLS_LOCAL_ARCHIVE_SMOKE:-}"; do
  case "$mode" in 1) ((modes+=1));; 0|'') ;; *) echo 'A fixture mode must be 0 or 1.' >&2; exit 1;; esac
done
[[ "$modes" -le 1 ]] || { echo 'Select at most one isolated fixture mode.' >&2; exit 1; }
case "${NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY:-}" in
  1) [[ "$NATIVE_MLS_LOCAL_CUTOVER_SMOKE" == 1 ]] || { echo 'DM-only lifecycle requires the cutover fixture.' >&2; exit 1; };;
  0|'') ;;
  *) echo 'Invalid DM-only lifecycle fixture option.' >&2; exit 1;;
esac
case "${NATIVE_MLS_LOCAL_WIDE16_SMOKE:-}" in
  1) [[ "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]] || { echo 'Wide capacity is only tested together with the existing conversion policy.' >&2; exit 1; };;
  0|'') ;;
  *) echo 'Invalid wide capacity fixture option.' >&2; exit 1;;
esac
case "${NATIVE_MLS_LOCAL_HTTPS_SMOKE:-}" in
  1) [[ "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 ]] || { echo 'HTTPS fixture must use required creation policy mode.' >&2; exit 1; };;
  0|'') ;;
  *) echo 'Invalid HTTPS fixture option.' >&2; exit 1;;
esac
: "${NATIVE_MLS_PG_BIN_DIR:?Set the PostgreSQL native bin directory.}"
: "${NATIVE_MLS_CHROMIUM_PATH:?Set the Chromium executable path.}"
[[ "$NATIVE_MLS_PG_BIN_DIR" = /* && -x "$NATIVE_MLS_PG_BIN_DIR/initdb" && -x "$NATIVE_MLS_PG_BIN_DIR/pg_ctl" && "$NATIVE_MLS_CHROMIUM_PATH" = /* && -x "$NATIVE_MLS_CHROMIUM_PATH" ]] || { echo 'Expected existing absolute local executable paths.' >&2; exit 1; }
if [[ "$NATIVE_MLS_SCREENSHOT_DIR" ]]; then
  [[ "$NATIVE_MLS_SCREENSHOT_DIR" = /* && -d "$NATIVE_MLS_SCREENSHOT_DIR" ]] || { echo 'Screenshot directory must exist and be an absolute local path.' >&2; exit 1; }
fi
# The toolchain autoloads local dotenv files; use a clean checkout instead.
shopt -s nullglob
for dir in . apps/web apps/server packages/db; do
  for path in "$dir"/.env "$dir"/.env.*; do
    [[ -e "$path" || -L "$path" ]] || continue
    case "$path" in *.example|*/.env.schema) ;; *) echo 'Use a clean checkout without local .env files.' >&2; exit 1;; esac
  done
done
shopt -u nullglob
python3 - <<'PY'
import os, socket, sys
ports = (3000, 3001, 38319, 38349) if any(os.environ.get(mode) == "1" for mode in ("NATIVE_MLS_LOCAL_CUTOVER_SMOKE", "NATIVE_MLS_LOCAL_REQUIRED_SMOKE", "NATIVE_MLS_LOCAL_EXISTING_SMOKE")) else (3000, 3001, 38319)
for port in ports:
    with socket.socket() as sock:
        try: sock.bind(('127.0.0.1', port))
        except OSError: sys.exit(f'Loopback port {port} is already in use; no fixture was started.')
PY
umask 077
tmp=$(mktemp -d /tmp/incommon-native-mls-fixture.XXXXXXXX)
local_pg() { local command="$1"; shift; LD_LIBRARY_PATH="${NATIVE_MLS_PG_LIB_DIR:-}" "$NATIVE_MLS_PG_BIN_DIR/$command" "$@"; }
pid_api= pid_web= pid_storage= started_pg=false
cleanup() {
  for pid in "$pid_api" "$pid_web" "$pid_storage"; do if [[ "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi; done
  for pid in "$pid_api" "$pid_web" "$pid_storage"; do if [[ "$pid" ]]; then wait "$pid" 2>/dev/null || true; fi; done
  if "$started_pg"; then local_pg pg_ctl -D "$tmp/pg" stop -m fast -w >/dev/null 2>&1 || true; fi
  python3 - "$tmp" <<'PY'
import pathlib, shutil, sys
p=pathlib.Path(sys.argv[1]); assert p.parent==pathlib.Path('/tmp') and p.name.startswith('incommon-native-mls-fixture.')
shutil.rmtree(p, ignore_errors=True)
PY
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export HOME="$tmp" XDG_CONFIG_HOME="$tmp/config" XDG_CACHE_HOME="$tmp/cache" XDG_DATA_HOME="$tmp/data" XDG_RUNTIME_DIR="$tmp/runtime"
mkdir -p "$XDG_RUNTIME_DIR"
export CI=true NODE_ENV=test SERVER_LISTEN_SCOPE=local PORT=3000 BETA_INVITE_ONLY=false WORKER_DISABLED=true HIBP_CHECK_ENABLED=false
export VARLOCK_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1 DO_NOT_TRACK=1 PH_OPT_OUT=true
export BETTER_AUTH_URL=http://localhost:3000 CORS_ORIGIN=http://localhost:3001 POLAR_SUCCESS_URL=http://localhost:3001 VITE_SERVER_URL=http://localhost:3000
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)" POLAR_ACCESS_TOKEN=fixture-absent
export E2EE_NATIVE_MLS_DEVICE_PILOT=true E2EE_NATIVE_MLS_DM_PILOT=true E2EE_NATIVE_MLS_WEB_ORIGIN=http://localhost:3001 VITE_E2EE_NATIVE_MLS_DM_PILOT=true
if [[ "$NATIVE_MLS_LOCAL_RESTART_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_GROUP_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_CUTOVER_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_ARCHIVE_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_DM_RESTART_PILOT=true VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT=true
else
  export E2EE_NATIVE_MLS_DM_RESTART_PILOT=false VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT=false
fi
if [[ "$NATIVE_MLS_LOCAL_GROUP_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_CUTOVER_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_GROUP_PILOT=true VITE_E2EE_NATIVE_MLS_GROUP_PILOT=true
else
  export E2EE_NATIVE_MLS_GROUP_PILOT=false VITE_E2EE_NATIVE_MLS_GROUP_PILOT=false
fi
if [[ "$NATIVE_MLS_LOCAL_CUTOVER_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_CUTOVER_PILOT=true VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT=true
  # Hosted ordinary-DM mode admits text only. Keep the synthetic storage
  # fixture for the distinct local group/media/cutover acceptance arms.
  if [[ "${NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY:-}" == 1 ]]; then
    export E2EE_NATIVE_MLS_MEDIA_PILOT=false VITE_E2EE_NATIVE_MLS_MEDIA_PILOT=false E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=false VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=false
  else
    # Reuse the guarded synthetic opaque-storage fixture, without provisioning or
    # contacting any real bucket. This is required to exercise the actual native
    # file-picker and download path in ordinary Messages after irreversible closure.
    export NATIVE_MLS_LOCAL_MEDIA_SMOKE=1 E2EE_NATIVE_MLS_MEDIA_PILOT=true VITE_E2EE_NATIVE_MLS_MEDIA_PILOT=true E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=true VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=true
    export S3_ENDPOINT=http://127.0.0.1:38349 S3_BUCKET=synthetic-public S3_PRIVATE_BUCKET=synthetic-native-private S3_REGION=us-east-1 S3_UPLOADS_ENABLED=true
    export AWS_ACCESS_KEY_ID="LOCALNATIVE$(openssl rand -hex 8)" AWS_SECRET_ACCESS_KEY="$(openssl rand -hex 32)"
  fi
else
  export E2EE_NATIVE_MLS_CUTOVER_PILOT=false VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT=false
fi
if [[ "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 || "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_REQUIRED_PILOT=true VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT=true
else
  export E2EE_NATIVE_MLS_REQUIRED_PILOT=false VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT=false
fi
if [[ "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT=true VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT=true
else
  export E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT=false VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT=false
fi
if [[ "$NATIVE_MLS_LOCAL_ARCHIVE_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=true VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=true
else
  export E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=false VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=false
fi
export E2EE_MATRIX_BOUND_ENABLED=false E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED=false VITE_E2EE_EXPERIMENTAL=false VITE_E2EE_ACCOUNT_ENABLED=false VITE_E2EE_CONVERSATION_CUTOVER_ENABLED=false
if [[ "$NATIVE_MLS_LOCAL_WIDE16_SMOKE" == 1 ]]; then
  export E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT=true VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT=true
fi
if [[ "${NATIVE_MLS_LOCAL_HTTPS_SMOKE:-}" == 1 ]]; then
  export NATIVE_MLS_LOCAL_HTTPS_SMOKE=1 NATIVE_MLS_HTTPS_FIXTURE_DIR="$tmp"
  export BETTER_AUTH_URL=https://localhost:3001 CORS_ORIGIN=https://localhost:3001 POLAR_SUCCESS_URL=https://localhost:3001 VITE_SERVER_URL=https://localhost:3001 E2EE_NATIVE_MLS_WEB_ORIGIN=https://localhost:3001
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1
  printf 'prior\n' > "$tmp/worker-version"
fi
pw="$(openssl rand -hex 16)"
printf '%s\n' "$pw" > "$tmp/pw"
export DATABASE_URL="postgresql://blabber:$pw@127.0.0.1:38319/blabber_test?schema=public"
local_pg initdb -U blabber -D "$tmp/pg" -A scram-sha-256 --pwfile="$tmp/pw" -E UTF8 --locale=C >"$tmp/init.log" 2>&1
local_pg pg_ctl -D "$tmp/pg" -l "$tmp/pg.log" -o "-h 127.0.0.1 -p 38319 -c unix_socket_directories=''" start -w >/dev/null
started_pg=true
if [[ -x "$NATIVE_MLS_PG_BIN_DIR/createdb" && -x "$NATIVE_MLS_PG_BIN_DIR/psql" ]]; then
  PGPASSWORD="$pw" LD_LIBRARY_PATH="${NATIVE_MLS_PG_LIB_DIR:-}" "$NATIVE_MLS_PG_BIN_DIR/createdb" -h 127.0.0.1 -p 38319 -U blabber blabber_test
  for migration in packages/db/prisma/migrations/*/migration.sql; do
    PGPASSWORD="$pw" LD_LIBRARY_PATH="${NATIVE_MLS_PG_LIB_DIR:-}" "$NATIVE_MLS_PG_BIN_DIR/psql" -h 127.0.0.1 -p 38319 -U blabber -d blabber_test -v ON_ERROR_STOP=1 -f "$migration" >>"$tmp/migrate.log" 2>&1
  done
else
  # Embedded PostgreSQL packages omit psql/createdb. Use an existing local postgres.js module.
  : "${NATIVE_MLS_POSTGRES_MODULE:?Set an absolute path to the installed postgres.js module entrypoint when psql is unavailable.}"
  [[ "$NATIVE_MLS_POSTGRES_MODULE" = /* && -f "$NATIVE_MLS_POSTGRES_MODULE" ]] || { echo 'Expected an installed local postgres.js entrypoint.' >&2; exit 1; }
  node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1"); assert.equal(url.port, "38319"); assert.equal(url.pathname, "/blabber_test"); assert.equal(url.username, "blabber");
url.search = "";
const adminUrl = new URL(url); adminUrl.pathname = "/postgres";
const { default: postgres } = await import(pathToFileURL(process.env.NATIVE_MLS_POSTGRES_MODULE).href);
const admin = postgres(adminUrl.href, { max: 1, prepare: false });
try { await admin`CREATE DATABASE blabber_test`; } finally { await admin.end(); }
const db = postgres(url.href, { max: 1, prepare: false });
try {
  const dir = "packages/db/prisma/migrations";
  const migrations = (await readdir(dir, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const migration of migrations) await db.unsafe(await readFile(`${dir}/${migration}/migration.sql`, "utf8")).simple();
} finally { await db.end(); }
JS
fi
echo 'All checked-in migration SQL applied to fresh disposable PostgreSQL.'
if [[ "${NATIVE_MLS_LOCAL_MEDIA_SMOKE:-}" == 1 ]]; then
  node scripts/native-mls-media-storage-fixture.mjs >"$tmp/storage.log" 2>&1 & pid_storage=$!
  for i in $(seq 1 30); do
    grep -q '^Synthetic native private storage ready' "$tmp/storage.log" && break
    kill -0 "$pid_storage" 2>/dev/null || { echo 'Synthetic opaque storage failed to start.' >&2; exit 1; }
    sleep 0.1
  done
  grep -q '^Synthetic native private storage ready' "$tmp/storage.log" || { echo 'Synthetic opaque storage did not become ready.' >&2; exit 1; }
fi
start_fixture_app() {
  local suffix="${1:-}" force=()
  [[ "$suffix" != "-off" ]] || force=(--force)
  (cd apps/server; exec node --import tsx --import ../../packages/db/test/local-postgres.mjs src/index.ts) >"$tmp/api${suffix}.log" 2>&1 & pid_api=$!
  if [[ "${NATIVE_MLS_LOCAL_HTTPS_SMOKE:-}" == 1 ]]; then
    # Build true production-format browser assets while the API and database
    # remain local/test-only. No Vercel identity is mocked for this fixture.
    (cd apps/web; NODE_ENV=production node node_modules/vite/bin/vite.js build --outDir "$tmp/dist" --emptyOutDir) > "$tmp/build${suffix}.log" 2>&1 || { tail -15 "$tmp/build${suffix}.log"; return 1; }
    node scripts/native-mls-https-loopback.mjs >"$tmp/web${suffix}.log" 2>&1 & pid_web=$!
    for i in $(seq 1 60); do
      if curl -sf http://localhost:3000/health >/dev/null && curl --cacert "$tmp/cert.pem" -sf https://localhost:3001/home >/dev/null; then return; fi
      kill -0 "$pid_api" "$pid_web" 2>/dev/null || { echo 'Disposable HTTPS MLS app exited.' >&2; return 1; }
      sleep 1
    done
    echo 'Disposable HTTPS app did not become ready.' >&2; return 1
  fi
  (cd apps/web; exec node node_modules/vite/bin/vite.js --config native-mls-browser-test.config.ts --mode test "${force[@]}") >"$tmp/web${suffix}.log" 2>&1 & pid_web=$!
  for i in $(seq 1 60); do
    if curl -sf http://localhost:3000/health >/dev/null && curl -sf http://localhost:3001/native-mls-browser-acceptance.local.html >/dev/null; then break; fi
    kill -0 "$pid_api" "$pid_web" 2>/dev/null || { echo 'Disposable native MLS app exited.' >&2; exit 1; }
    sleep 1
  done
  curl -sf http://localhost:3000/health >/dev/null && curl -sf http://localhost:3001/native-mls-browser-acceptance.local.html >/dev/null || { echo 'Disposable loopback app did not become ready.' >&2; exit 1; }
}
start_fixture_app
if [[ "${NATIVE_MLS_LOCAL_HTTPS_SMOKE:-}" == 1 ]]; then
  (cd apps/server; NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api.log" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-https-browser.mjs)
  kill "$pid_api" "$pid_web" 2>/dev/null || true
  wait "$pid_api" 2>/dev/null || true
  wait "$pid_web" 2>/dev/null || true
  pid_api= pid_web=
  for gate in E2EE_NATIVE_MLS_DEVICE_PILOT E2EE_NATIVE_MLS_DM_PILOT E2EE_NATIVE_MLS_DM_RESTART_PILOT E2EE_NATIVE_MLS_GROUP_PILOT E2EE_NATIVE_MLS_CUTOVER_PILOT E2EE_NATIVE_MLS_REQUIRED_PILOT E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT E2EE_NATIVE_MLS_MEDIA_PILOT E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT VITE_E2EE_NATIVE_MLS_DM_PILOT VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT VITE_E2EE_NATIVE_MLS_GROUP_PILOT VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT VITE_E2EE_NATIVE_MLS_MEDIA_PILOT VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT; do export "$gate=false"; done
  start_fixture_app -off
  (cd apps/server; NATIVE_MLS_HTTPS_FLAGS_OFF=1 NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api-off.log" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-https-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_WIDE16_SMOKE" == 1 ]]; then
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-group-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_EXISTING_SMOKE" == 1 ]]; then
  (cd apps/server; NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api.log" NATIVE_MLS_EXISTING_MANIFEST="$tmp/existing.json" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-existing-browser.mjs)
  # The first browser has closed. Restart only these two fixture processes with
  # all native app gates disabled, keeping the SAME durable synthetic DB policy.
  # Fresh sign-in/real browser rendering must never resurrect ordinary sending.
  kill "$pid_api" "$pid_web" 2>/dev/null || true
  wait "$pid_api" 2>/dev/null || true
  wait "$pid_web" 2>/dev/null || true
  pid_api= pid_web=
  for gate in E2EE_NATIVE_MLS_DEVICE_PILOT E2EE_NATIVE_MLS_DM_PILOT E2EE_NATIVE_MLS_DM_RESTART_PILOT E2EE_NATIVE_MLS_GROUP_PILOT E2EE_NATIVE_MLS_CUTOVER_PILOT E2EE_NATIVE_MLS_REQUIRED_PILOT E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT E2EE_NATIVE_MLS_MEDIA_PILOT E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT VITE_E2EE_NATIVE_MLS_DM_PILOT VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT VITE_E2EE_NATIVE_MLS_GROUP_PILOT VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT VITE_E2EE_NATIVE_MLS_MEDIA_PILOT VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT; do export "$gate=false"; done
  start_fixture_app -off
  (cd apps/server; NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api-off.log" NATIVE_MLS_EXISTING_MANIFEST="$tmp/existing.json" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-existing-off-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_REQUIRED_SMOKE" == 1 ]]; then
  (cd apps/server; NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api.log" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-required-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_CUTOVER_SMOKE" == 1 ]]; then
  (cd apps/server; NATIVE_MLS_LOCAL_API_LOG_FILE="$tmp/api.log" node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-cutover-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_ARCHIVE_SMOKE" == 1 ]]; then
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-history-archive-browser.mjs
    node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-device-archive-ui-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_GROUP_SMOKE" == 1 ]]; then
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-group-browser.mjs
    node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-group-ui-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_REPLACEMENT_SMOKE" == 1 ]]; then
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-device-replacement-browser.mjs)
elif [[ "$NATIVE_MLS_LOCAL_RESTART_SMOKE" == 1 ]]; then
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-dm-restart-browser.mjs
    node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-dm-ui-browser.mjs)
else
  (cd apps/server; node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-dm-browser.mjs
    NATIVE_MLS_LOCAL_DROP_PACKAGE_ACK=1 node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-dm-browser.mjs
    node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-dm-ui-browser.mjs)
fi
