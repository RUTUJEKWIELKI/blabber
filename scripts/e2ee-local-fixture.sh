#!/usr/bin/env bash
# Disposable managed E2EE acceptance harness. Never point it at hosted services.
set -euo pipefail
if [[ "$*" == *'--debug'* || "${DEBUG:-}" || "${PWDEBUG:-}" || "${E2EE_LOCAL_SMOKE:-}" != 1 ]]; then
  echo 'Set E2EE_LOCAL_SMOKE=1; do not enable debug logging.' >&2; exit 1
fi
script="$(realpath "$0")"
# Strip every inherited service credential before any repo code runs.
if [[ "${1:-}" != --fixture-clean-environment ]]; then
  exec env -i PATH="$PATH" E2EE_LOCAL_SMOKE=1 E2EE_LOCAL_SMOKE_EXTENDED="${E2EE_LOCAL_SMOKE_EXTENDED:-}" E2EE_LOCAL_SMOKE_CUTOVER="${E2EE_LOCAL_SMOKE_CUTOVER:-}" \
    E2EE_LOCAL_PG_BIN_DIR="${E2EE_LOCAL_PG_BIN_DIR:-}" E2EE_LOCAL_PG_LIB_DIR="${E2EE_LOCAL_PG_LIB_DIR:-}" \
    E2EE_LOCAL_PG_NODE_MODULE="${E2EE_LOCAL_PG_NODE_MODULE:-}" E2EE_LOCAL_SYNAPSE_PYTHON="${E2EE_LOCAL_SYNAPSE_PYTHON:-}" \
    E2EE_LOCAL_CADDY="${E2EE_LOCAL_CADDY:-}" E2EE_LOCAL_CHROMIUM_PATH="${E2EE_LOCAL_CHROMIUM_PATH:-}" \
    bash "$script" --fixture-clean-environment
fi
shift
# Defend the private re-entry argument against accidental use with a live env.
while IFS= read -r name;do
  case "$name" in PATH|E2EE_LOCAL_SMOKE|E2EE_LOCAL_SMOKE_EXTENDED|E2EE_LOCAL_SMOKE_CUTOVER|E2EE_LOCAL_PG_BIN_DIR|E2EE_LOCAL_PG_LIB_DIR|E2EE_LOCAL_PG_NODE_MODULE|E2EE_LOCAL_SYNAPSE_PYTHON|E2EE_LOCAL_CADDY|E2EE_LOCAL_CHROMIUM_PATH|PWD|OLDPWD|SHLVL|_) ;;
    *) unset "$name" ;;
  esac
done < <(compgen -e)
cd "$(dirname "$script")/.."
if [[ "$#" != 0 ]]; then echo 'The fixture accepts configuration only through the documented environment variables.' >&2;exit 1;fi
: "${E2EE_LOCAL_PG_BIN_DIR:?Set the PostgreSQL native bin directory.}"
: "${E2EE_LOCAL_SYNAPSE_PYTHON:?Set the interpreter with the pinned Synapse release.}"
: "${E2EE_LOCAL_CADDY:?Set the executable for the pinned Caddy release.}"
: "${E2EE_LOCAL_CHROMIUM_PATH:?Set the executable path to a local Chromium browser.}"
for path in "$E2EE_LOCAL_PG_BIN_DIR" "$E2EE_LOCAL_SYNAPSE_PYTHON" "$E2EE_LOCAL_CADDY" "$E2EE_LOCAL_CHROMIUM_PATH";do
  [[ "$path" = /* && -e "$path" ]] || { echo 'Dependency paths must be existing, absolute local paths.' >&2;exit 1; }
done
# Env isolation also requires no on-disk .env files that the toolchain might autoload.
shopt -s nullglob
for dir in . apps/web apps/server packages/db;do
  for path in "$dir"/.env "$dir"/.env.*;do
    [[ -e "$path" || -L "$path" ]] || continue
    case "$path" in *.example|*/.env.schema) ;; *) echo 'Use a clean checkout without local .env files.' >&2; exit 1;;esac
  done
done
shopt -u nullglob
pgbin="$E2EE_LOCAL_PG_BIN_DIR"
local_pg() { local command="$1"; shift; LD_LIBRARY_PATH="${E2EE_LOCAL_PG_LIB_DIR:-}" "$pgbin/$command" "$@"; }
# Test loopback ports before provisioning. Refuse to coexist with another stack.
python3 - <<'PY'
import socket, sys
for port in (3000,3001,49374,18007,18008,18009):
    with socket.socket() as sock:
        try: sock.bind(('127.0.0.1',port))
        except OSError: sys.exit(f'Loopback port {port} is already in use; no fixture was started.')
PY
umask 077
tmp=$(mktemp -d /tmp/incommon-assurance-app.XXXXXXXX)
export HOME="$tmp" XDG_CONFIG_HOME="$tmp/config" XDG_CACHE_HOME="$tmp/cache" XDG_DATA_HOME="$tmp/data"
marker=/tmp/incommon-e2ee-app-fixture.json
started_pg=false
owns_marker=false
pid_api= pid_web= pid_relay=
cleanup(){
  if "$owns_marker" && [[ -f "$marker" ]] && grep -q "\"pid\":$$," "$marker"; then unlink "$marker"; fi
  for pid in "$pid_api" "$pid_web" "$pid_relay"; do if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true;fi;done
  for pid in "$pid_api" "$pid_web" "$pid_relay"; do if [[ -n "$pid" ]]; then wait "$pid" 2>/dev/null || true;fi;done
  if "$started_pg";then local_pg pg_ctl -D "$tmp/pg" stop -m fast -w >/dev/null 2>&1 || true;fi
  python3 - "$tmp" <<'PY'
import pathlib, shutil,sys
p=pathlib.Path(sys.argv[1]); assert p.parent==pathlib.Path('/tmp') and p.name.startswith('incommon-assurance-app.')
shutil.rmtree(p,ignore_errors=True)
PY
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ ! -e "$marker" && ! -L "$marker" ]] || { echo 'Fixture marker already exists; no fixture was started.' >&2;exit 1; }
export VARLOCK_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 PH_OPT_OUT=true
export CI=true
# Build before setting any synthetic service credentials in the environment.
cutover=false
if [[ "${E2EE_LOCAL_SMOKE_CUTOVER:-}" = 1 ]]; then cutover=true; fi
(cd apps/web; NODE_ENV=production VITE_SERVER_URL=http://localhost:3001 VITE_E2EE_EXPERIMENTAL=true \
  VITE_E2EE_ACCOUNT_ENABLED=true VITE_E2EE_CONVERSATION_CUTOVER_ENABLED="$cutover" VITE_E2EE_MATRIX_HOMESERVER=http://127.0.0.1:18008 \
  node node_modules/vite/bin/vite.js build --outDir "$tmp/web-dist" > "$tmp/build.log" 2>&1) || { echo 'Production web build failed.' >&2;exit 1; }
echo 'Production-mode web build completed.'
export NODE_ENV=test SERVER_LISTEN_SCOPE=local PORT=3000 BETA_INVITE_ONLY=false WORKER_DISABLED=true HIBP_CHECK_ENABLED=false
export BETTER_AUTH_URL=http://localhost:3001 CORS_ORIGIN=http://localhost:3001 POLAR_SUCCESS_URL=http://localhost:3001
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)" POLAR_ACCESS_TOKEN=fixture-absent
pw="$(openssl rand -hex 16)"
printf '%s\n' "$pw" > "$tmp/pw"
export DATABASE_URL="postgresql://blabber:$pw@127.0.0.1:49374/blabber_test?schema=public"
local_pg initdb -U blabber -D "$tmp/pg" -A scram-sha-256 --pwfile="$tmp/pw" -E UTF8 --locale=C >"$tmp/init.log" 2>&1
local_pg pg_ctl -D "$tmp/pg" -l "$tmp/pg.log" -o "-h 127.0.0.1 -p 49374 -c unix_socket_directories=''" start -w >/dev/null
started_pg=true
if [[ -x "$pgbin/createdb" ]]; then
  PGPASSWORD="$pw" local_pg createdb -h 127.0.0.1 -p 49374 -U blabber blabber_test
else
  : "${E2EE_LOCAL_PG_NODE_MODULE:?Native embedded PostgreSQL without createdb requires the absolute path to the pg Node module.}"
  [[ "$E2EE_LOCAL_PG_NODE_MODULE" = /* && -e "$E2EE_LOCAL_PG_NODE_MODULE" ]] || { echo 'Expected absolute path to installed pg Node module.' >&2;exit 1; }
  node -e 'const {Client}=require(process.env.E2EE_LOCAL_PG_NODE_MODULE);(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL.replace("/blabber_test","/postgres")});await c.connect();await c.query("CREATE DATABASE blabber_test");await c.end()})().catch(()=>process.exit(1))'
fi
(cd packages/db; ./node_modules/.bin/prisma migrate deploy > "$tmp/migrate.log" 2>&1) || { echo 'Disposable database migration failed.' >&2; exit 1; }
echo 'All pending migrations applied to fresh disposable database.'
if "$cutover"; then
  (cd apps/server; RUN_CUTOVER_PG=1 node --import tsx --import ../../packages/db/test/local-postgres.mjs --test src/secure-conversation-cutover.pg.test.ts src/secure-conversation-archive.pg.test.ts > "$tmp/cutover-pg.log" 2>&1) || { echo 'Ordinary conversation cutover PostgreSQL regression failed.' >&2;exit 1; }
  echo 'Ordinary conversation cutover PostgreSQL regression passed.'
fi
relay_args=(--caddy "$E2EE_LOCAL_CADDY" --serve)
if "$cutover"; then relay_args+=(--cutover); fi
"$E2EE_LOCAL_SYNAPSE_PYTHON" deploy/e2ee/check-native-stack.py "${relay_args[@]}" >"$tmp/relay-info" 2>&1 & pid_relay=$!
for i in $(seq 1 90);do grep -q '^Disposable fixture remains active.' "$tmp/relay-info" && break; kill -0 "$pid_relay" 2>/dev/null || { echo 'Disposable Matrix stack failed.' >&2;exit 1; };sleep 1;done
export E2EE_MATRIX_AS_TOKEN_FILE="$(sed -n 's/^Disposable fixture remains active. AS token FILE for a local API: //p' "$tmp/relay-info")"
[[ "$E2EE_MATRIX_AS_TOKEN_FILE" = /tmp/incommon-pilot-fixture-*/bound/as-token && -f "$E2EE_MATRIX_AS_TOKEN_FILE" ]] || { echo 'Matrix fixture did not become ready.' >&2;exit 1; }
export E2EE_MATRIX_BOUND_ENABLED=true E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED="$cutover" E2EE_MATRIX_SERVER_NAME=pilot.invalid E2EE_MATRIX_PUBLIC_ORIGIN=http://127.0.0.1:18008 E2EE_MATRIX_WEB_ORIGIN=http://localhost:3001 E2EE_MATRIX_INTERNAL_ORIGIN=http://127.0.0.1:18009
(cd apps/server; exec node --import tsx --import ../../packages/db/test/local-postgres.mjs src/index.ts) > "$tmp/api.log" 2>&1 & pid_api=$!
node scripts/e2ee-local-fixture-web.mjs "$tmp/web-dist" > "$tmp/web.log" 2>&1 & pid_web=$!
for i in $(seq 1 45);do if curl -sf http://127.0.0.1:3000/health >/dev/null && curl -sf http://localhost:3001/secure-messages >/dev/null;then break;fi;sleep 1;done
curl -sf http://127.0.0.1:3000/health >/dev/null && curl -sf http://localhost:3001/secure-messages >/dev/null || { echo 'Loopback application failed its health check.' >&2;exit 1; }
(set -o noclobber; printf '{"webOrigin":"http://localhost:3001","apiOrigin":"http://localhost:3000","matrixOrigin":"http://127.0.0.1:18008","disposable":true,"pid":%s,"scope":"local"}\n' "$$" >"$marker")
owns_marker=true
echo 'Disposable fixture ready (PostgreSQL, Fastify API, production Vite build, native Synapse/Caddy).'
node scripts/e2ee-local-browser-smoke.mjs
