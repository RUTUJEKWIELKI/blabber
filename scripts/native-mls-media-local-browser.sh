#!/usr/bin/env bash
# Disposable v2 file-encryption browser smoke, isolated from other native suites.
set -euo pipefail
[[ "${NATIVE_MLS_LOCAL_MEDIA_SMOKE:-}" == 1 && -z "${DEBUG:-}" && -z "${PWDEBUG:-}" ]] || {
  echo 'Set NATIVE_MLS_LOCAL_MEDIA_SMOKE=1; do not enable debug logging.' >&2; exit 1;
}
script="$(realpath "$0")"
if [[ "${1:-}" != --fixture-clean-environment ]]; then
  exec env -i PATH="$PATH" NATIVE_MLS_LOCAL_MEDIA_SMOKE=1 NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE="${NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE:-}" NATIVE_MLS_PG_BIN_DIR="${NATIVE_MLS_PG_BIN_DIR:-}" \
    NATIVE_MLS_PG_LIB_DIR="${NATIVE_MLS_PG_LIB_DIR:-}" NATIVE_MLS_POSTGRES_MODULE="${NATIVE_MLS_POSTGRES_MODULE:-}" \
    NATIVE_MLS_CHROMIUM_PATH="${NATIVE_MLS_CHROMIUM_PATH:-}" bash "$script" --fixture-clean-environment
fi
shift
while IFS= read -r name; do
  case "$name" in PATH|NATIVE_MLS_LOCAL_MEDIA_SMOKE|NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE|NATIVE_MLS_PG_BIN_DIR|NATIVE_MLS_PG_LIB_DIR|NATIVE_MLS_POSTGRES_MODULE|NATIVE_MLS_CHROMIUM_PATH|PWD|OLDPWD|SHLVL|_) ;; *) unset "$name";; esac
done < <(compgen -e)
cd "$(dirname "$script")/.."
[[ "$#" == 0 ]] || exit 1
: "${NATIVE_MLS_PG_BIN_DIR:?Set PostgreSQL native bin directory.}"
: "${NATIVE_MLS_CHROMIUM_PATH:?Set Chromium executable.}"
[[ "$NATIVE_MLS_PG_BIN_DIR" = /* && -x "$NATIVE_MLS_PG_BIN_DIR/initdb" && -x "$NATIVE_MLS_PG_BIN_DIR/pg_ctl" && "$NATIVE_MLS_CHROMIUM_PATH" = /* && -x "$NATIVE_MLS_CHROMIUM_PATH" ]]
shopt -s nullglob
for dir in . apps/web apps/server packages/db; do
  for path in "$dir"/.env "$dir"/.env.*; do
    [[ -e "$path" || -L "$path" ]] || continue
    case "$path" in *.example|*/.env.schema) ;; *) echo 'Use a clean checkout without local .env files.' >&2; exit 1;; esac
  done
done
shopt -u nullglob
python3 - <<'PY'
import socket, sys
for port in (3030,3031,38339,38349):
    with socket.socket() as sock:
        try: sock.bind(('127.0.0.1', port))
        except OSError: sys.exit(f'Loopback port {port} is already in use; no fixture was started.')
PY
umask 077
tmp=$(mktemp -d /tmp/incommon-native-media-fixture.XXXXXXXX)
local_pg(){ local command="$1";shift;LD_LIBRARY_PATH="${NATIVE_MLS_PG_LIB_DIR:-}" "$NATIVE_MLS_PG_BIN_DIR/$command" "$@"; }
pid_api= pid_web= pid_storage= started_pg=false
cleanup(){
  local status=$?
  if [[ "$status" != 0 && -f "$tmp/storage.log" ]];then tail -15 "$tmp/storage.log" >&2;fi
  for pid in "$pid_api" "$pid_web" "$pid_storage"; do if [[ "$pid" ]]; then kill "$pid" 2>/dev/null||true;fi;done
  for pid in "$pid_api" "$pid_web" "$pid_storage"; do if [[ "$pid" ]]; then wait "$pid" 2>/dev/null||true;fi;done
  if "$started_pg";then local_pg pg_ctl -D "$tmp/pg" stop -m fast -w >/dev/null 2>&1||true;fi
  python3 - "$tmp" <<'PY'
import pathlib,shutil,sys
p=pathlib.Path(sys.argv[1]);assert p.parent==pathlib.Path('/tmp') and p.name.startswith('incommon-native-media-fixture.')
shutil.rmtree(p,ignore_errors=True)
PY
}
trap cleanup EXIT;trap 'exit 130' INT;trap 'exit 143' TERM
export HOME="$tmp" XDG_CONFIG_HOME="$tmp/config" XDG_CACHE_HOME="$tmp/cache" XDG_DATA_HOME="$tmp/data" XDG_RUNTIME_DIR="$tmp/runtime"
mkdir -p "$XDG_RUNTIME_DIR"
export CI=true NODE_ENV=test SERVER_LISTEN_SCOPE=local PORT=3030 BETA_INVITE_ONLY=false WORKER_DISABLED=true HIBP_CHECK_ENABLED=false
export VARLOCK_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1 DO_NOT_TRACK=1 PH_OPT_OUT=true
export BETTER_AUTH_URL=http://localhost:3030 CORS_ORIGIN=http://localhost:3031 POLAR_SUCCESS_URL=http://localhost:3031 VITE_SERVER_URL=http://localhost:3030
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)" POLAR_ACCESS_TOKEN=fixture-absent
export E2EE_NATIVE_MLS_DEVICE_PILOT=true E2EE_NATIVE_MLS_DM_PILOT=true E2EE_NATIVE_MLS_WEB_ORIGIN=http://localhost:3031 VITE_E2EE_NATIVE_MLS_DM_PILOT=true
export E2EE_NATIVE_MLS_DM_RESTART_PILOT=true VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT=true E2EE_NATIVE_MLS_MEDIA_PILOT=true VITE_E2EE_NATIVE_MLS_MEDIA_PILOT=true
if [[ "$NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE" == 1 ]];then
  export E2EE_NATIVE_MLS_GROUP_PILOT=true VITE_E2EE_NATIVE_MLS_GROUP_PILOT=true E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=true VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=true
else
  export E2EE_NATIVE_MLS_GROUP_PILOT=false VITE_E2EE_NATIVE_MLS_GROUP_PILOT=false E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=false VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT=false
fi
export E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=false VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=false
export E2EE_MATRIX_BOUND_ENABLED=false E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED=false VITE_E2EE_EXPERIMENTAL=false VITE_E2EE_ACCOUNT_ENABLED=false VITE_E2EE_CONVERSATION_CUTOVER_ENABLED=false
export S3_ENDPOINT=http://127.0.0.1:38349 S3_BUCKET=synthetic-public S3_PRIVATE_BUCKET=synthetic-native-private S3_REGION=us-east-1 S3_UPLOADS_ENABLED=true
export AWS_ACCESS_KEY_ID="LOCALNATIVE$(openssl rand -hex 8)" AWS_SECRET_ACCESS_KEY="$(openssl rand -hex 32)"
pw="$(openssl rand -hex 16)";printf '%s\n' "$pw" >"$tmp/pw"
export DATABASE_URL="postgresql://blabber:$pw@127.0.0.1:38339/blabber_test?schema=public"
local_pg initdb -U blabber -D "$tmp/pg" -A scram-sha-256 --pwfile="$tmp/pw" -E UTF8 --locale=C >"$tmp/init.log" 2>&1
local_pg pg_ctl -D "$tmp/pg" -l "$tmp/pg.log" -o "-h 127.0.0.1 -p 38339 -c unix_socket_directories=''" start -w >/dev/null
started_pg=true
if [[ -x "$NATIVE_MLS_PG_BIN_DIR/createdb" ]]; then
  PGPASSWORD="$pw" LD_LIBRARY_PATH="${NATIVE_MLS_PG_LIB_DIR:-}" "$NATIVE_MLS_PG_BIN_DIR/createdb" -h 127.0.0.1 -p 38339 -U blabber blabber_test
else
  : "${NATIVE_MLS_POSTGRES_MODULE:?Set an absolute local postgres.js entrypoint.}"
  [[ "$NATIVE_MLS_POSTGRES_MODULE" = /* && -f "$NATIVE_MLS_POSTGRES_MODULE" ]]
  node --input-type=module <<'JS'
import assert from "node:assert/strict";import { pathToFileURL } from "node:url";
const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,"127.0.0.1");assert.equal(url.port,"38339");assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");url.search="";url.pathname="/postgres";
const {default:postgres}=await import(pathToFileURL(process.env.NATIVE_MLS_POSTGRES_MODULE).href);
const admin=postgres(url.href,{max:1,prepare:false});try{await admin`CREATE DATABASE blabber_test`;}finally{await admin.end()}
JS
fi
(cd packages/db; ./node_modules/.bin/prisma migrate deploy >"$tmp/migrate.log" 2>&1) || { echo 'Disposable native media migration failed.' >&2;exit 1; }
echo 'All migrations applied to fresh disposable PostgreSQL.'
node scripts/native-mls-media-storage-fixture.mjs >"$tmp/storage.log" 2>&1 & pid_storage=$!
for i in $(seq 1 30);do grep -q '^Synthetic native private storage ready' "$tmp/storage.log"&&break;kill -0 "$pid_storage" 2>/dev/null||{ echo 'Synthetic storage failed to start.' >&2;exit 1; };sleep 0.1;done
grep -q '^Synthetic native private storage ready' "$tmp/storage.log"
(cd apps/server;exec node --import tsx --import ../../packages/db/test/local-postgres.mjs src/index.ts)>"$tmp/api.log" 2>&1 & pid_api=$!
(cd apps/web;exec node node_modules/vite/bin/vite.js --config native-mls-browser-test.config.ts --mode test)>"$tmp/web.log" 2>&1 & pid_web=$!
for i in $(seq 1 60);do
  if curl -sf http://localhost:3030/health >/dev/null&&curl -sf http://localhost:3031/native-mls-browser-acceptance.local.html >/dev/null;then break;fi
  kill -0 "$pid_api" "$pid_web" "$pid_storage" 2>/dev/null||{ echo 'Disposable local media app exited.' >&2;exit 1; };sleep 1
done
curl -sf http://localhost:3030/health >/dev/null&&curl -sf http://localhost:3031/native-mls-browser-acceptance.local.html >/dev/null||{ echo 'Loopback media application not ready.' >&2;exit 1; }
if [[ "$NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE" == 1 ]];then
  (cd apps/server;node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-group-media-browser.mjs)
else
  (cd apps/server;node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-media-browser.mjs)
fi
