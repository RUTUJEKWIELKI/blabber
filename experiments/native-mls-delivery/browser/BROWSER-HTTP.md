# Real browser + Incommon candidate-device HTTP acceptance

This **local-only** test runs real Better Auth registration in two independent Chromium profiles, native WebCrypto + Rust/WASM device creation, the non-production Fastify candidate-device routes and the actual Prisma schema in an empty PostgreSQL database. The test verifies both actual MLS public keys persisted as candidate device records, exact account/device binding, reload and repeat possession challenge, rejection of a foreign account and a revoked device, no Matrix identity and no existing plaintext conversation fence for the fixture accounts. It uses no existing accounts or private messages. It does not activate MLS delivery, certify a candidate peer, or create production E2EE conversations.

## Reproduction (Unix, disposable fixture only)

Use a **fresh checkout with no deployment `.env` files**, Node 24, the repository's pinned package manager, a trusted local PostgreSQL 16 executable installation and Chromium. Install the project and experiment dependencies from their respective lock files:

```sh
pnpm install --frozen-lockfile
(cd experiments/native-mls-delivery/browser && npm ci --ignore-scripts)
(cd experiments/native-mls-delivery/browser && npx playwright-core install chromium --only-shell)
```

If Chromium is already installed, set `CHROMIUM_EXECUTABLE_PATH` to its binary instead of downloading a browser. Use `initdb` and `pg_ctl` to start an independent, temporary PostgreSQL 16 cluster (not your development or production cluster). For example, from the repository root in an isolated shell with `initdb`, `pg_ctl` and `createdb` available:

```sh
set -eu
ROOT="$(mktemp -d)"
chmod 700 "$ROOT"
PASSWORD="$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("base64url"))')"
printf '%s\n' "$PASSWORD" > "$ROOT/pw"
chmod 600 "$ROOT/pw"
# Choose three unused local ports before running.
PGPORT=55432
APIPORT=38357
WEBPORT=38358
initdb -D "$ROOT/data" -U blabber --auth-host=scram-sha-256 --auth-local=reject --pwfile="$ROOT/pw" --no-locale -E UTF8
pg_ctl -D "$ROOT/data" -l "$ROOT/db.log" -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p $PGPORT" -w start
trap 'pg_ctl -D "$ROOT/data" -m fast -w stop' EXIT
PGPASSWORD="$PASSWORD" createdb -h 127.0.0.1 -p "$PGPORT" -U blabber blabber_test
export DATABASE_URL="postgresql://blabber:$PASSWORD@127.0.0.1:$PGPORT/blabber_test?schema=public" CI=true NODE_ENV=test
pnpm --filter @blabber/db db:migrate:deploy
pnpm --filter @blabber/db db:generate
export BETTER_AUTH_URL="http://127.0.0.1:$APIPORT" CORS_ORIGIN="http://127.0.0.1:$WEBPORT"
(cd apps/server && node --import tsx --import ../../packages/db/test/local-postgres.mjs test/native-mls-device-browser.mjs)
```

The test refuses non-loopback origins or database address, non-test mode, an existing populated user table or a checkout with deployment `.env` files. It starts only a child Fastify process with explicit local, synthetic configuration and dedicated loopback asset origin. Browser requests to any other origin are aborted. Closing the shell stops the disposable PostgreSQL instance; you may remove **that temporary directory** afterwards. Do not copy deployment secrets into this workflow.

Verified locally with PostgreSQL 16.16 (41 migrations), Chromium 158.0.8127.0 and actual application HTTP endpoints: two browser registrations/enrollments, owner/device and exact MLS public key matched in PostgreSQL, key identity persisted after page reload, both foreign-device and revoked-device checks denied, and zero external requests. This is a functional acceptance test, not production release validation or cryptographic audit.
