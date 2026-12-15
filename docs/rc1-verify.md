# RC1 — verification: what was checked and what requires a live environment

As of 2026-12-14. Author environment: **no Docker, no pnpm
in PATH, GitHub Actions blocked by billing**. Everything below is
split into done and not done — SKIP is not a pass.

## Commands (root package.json)

| Command | Implementation | Notes |
|---|---|---|
| `pnpm setup:local [-- --install]` | `scripts/setup-local.mjs` | node/pnpm/docker, `.env` from example without overwriting |
| `pnpm dev:full [-- --no-migrate\|--infra-only]` | `scripts/dev-full.mjs` | compose + migrations + dev; without Docker, app-only mode with `DATABASE_URL` |
| `pnpm verify:all [-- --quick\|--no-docker\|--skip-e2e]` | `scripts/verify-all.mjs` | PASS/FAIL/SKIP; exit 1 only from executed FAILs |
| `pnpm test:integration` | `scripts/test-integration.mjs` | HTTP/TCP service probes; without services SKIP+instructions, exit 0 |
| `pnpm test:e2e [-- --project=chromium]` | `scripts/test-e2e.mjs` | Playwright wrapper; unavailable web = exit 2 with instructions |
| `pnpm test:load [-- --url= --concurrency= --duration=]` | `scripts/test-load.mjs` | node fetch, p50/p95/p99; non-localhost requires `--allow-remote` |
| `pnpm test:accessibility [-- --url=]` | `scripts/test-accessibility.mjs` | static + Playwright DOM; axe only if `@axe-core/playwright` is installed |
| `pnpm beta:check [-- --env= --url=]` | `scripts/beta-check.mjs` | beta-readiness criteria; human ones = SKIP |
| `pnpm seed:demo` | `scripts/seed-demo.mjs` | another RC1 package's script, here only the entry |
| `pnpm doctor [-- --production]` | `scripts/doctor.mjs` | diagnostics without revealing secrets |
| `pnpm env:check` | `scripts/env-check.mjs --production` | refuses dev secrets/placeholders/localhost |
| `pnpm healthcheck [url]` | `scripts/healthcheck.mjs` | exit 0 only with `/health` status ok |

Operational scripts: `scripts/setup.sh`, `setup.ps1` (Windows),
`deploy.sh`, `rollback.sh`, `healthcheck.sh`, `doctor.sh`,
`backup.sh`/`restore.sh` (extended with `BACKUP_MODE=docker` +
`ENV_FILE`, host/DATABASE_URL mode backward compatibility preserved).

## Deployment files

- `docker-compose.test.yml` — `blabber-test` project, separate network
  and volumes, test ports on 127.0.0.1 (Postgres 55432, Redis 56379,
  MinIO 59000/59001, Mailpit 51025/58025, LiveKit 57880, coturn 53478,
  server 3300, web 3301), `app` and `e2e` profiles (Playwright
  `mcr.microsoft.com/playwright:v1.66.0-noble` = `@playwright/test` 1.66.0).
- `docker-compose.production.yml` — no default secrets
  (`${VAR:?}`), Postgres/Redis without host ports, server/web/minio-console
  only 127.0.0.1, LiveKit/coturn UDP publicly, `caddy` profile
  (automatic HTTPS), healthchecks, `unless-stopped` restart,
  log rotation, named volumes.
- `deploy/caddy/Caddyfile` — app/api/live/files from env, HSTS, SSE without
  buffering (`flush_interval -1`), body limit on files (16MB).
- `.env.production.example` — all variables, Polish comments,
  `ZMIEN_MNIE` placeholders (env-check rejects them).
  **Note:** `.gitignore` has `.env.*`, so the file requires `git add -f`
  or an exception in `.gitignore` — otherwise it will not enter the commit.
- `docs/START-HERE.md` — Polish instructions for a non-admin.

Images: pins as in `docker-compose.yml` (postgres 16.9, redis 7.4.5,
pgsty/silo, coturn 4.19.2-r0, livekit v1.13.11). New pins to
confirm at first pull: `axllent/mailpit:v1.22.3`,
`caddy:2.10.2-alpine`, `mcr.microsoft.com/playwright:v1.66.0-noble`
(overridable via `MAILPIT_IMAGE`/`CADDY_IMAGE`/`PLAYWRIGHT_IMAGE`).

## Run results in the author environment (2026-12-14)

- `bash -n scripts/*.sh` — OK. `node --check` of all new
  `.mjs` — OK. YAML of both compose files — parses (python yaml), service lists
  match the design. PowerShell: static review only
  (no `pwsh` in the environment) — simple syntax, no cmdlets beyond
  the basic ones; to confirm on Windows.
- `node scripts/env-check.mjs --production --file=.env.production.example`
  — correctly **FAIL** (placeholders/dev, exit 1): the example will not pass
  as production.
- `node scripts/test-integration.mjs` — all services SKIP
  (ECONNREFUSED), instructions for setting up the environment, exit 0.
- `node scripts/beta-check.mjs` — PASS=11 (files, beta_launch migration
  present, migration audit, scripts), SKIP=12 (production env, Docker,
  human criteria), FAIL=0.
- `node scripts/test-accessibility.mjs` — PASS=7, WARN=1 (2×
  div/span onClick without role/tabIndex — heuristic), SKIP=1 (dynamic:
  web not running).
- `node scripts/doctor.mjs` — PASS=2, WARN=9 (no pnpm/Docker/.env,
  services silent) — consistent with the environment.
- `node scripts/test-load.mjs` against a local dummy HTTP:
  4900 requests/2 s, 0 errors, p50/p95/p99 reported, exit 0.
  Against a non-running server: exit 2 with instructions.
- `node scripts/test-e2e.mjs` without web: exit 2, test environment
  instructions (not a wall of timeouts).
- `setup-local` in a temporary copy: creates `.env` from example, a second
  run does not overwrite it; missing pnpm reported as FAIL with instructions.
- `verify:all`: see the section below (updated after the run).

## verify:all — run in this environment

Run 2026-12-14 (no Docker, no pnpm in PATH, no Prisma
client `packages/db/prisma/generated`, parallel work of other packages
in the same tree): **PASS=4 FAIL=2 SKIP=6, exit 1**.

- PASS: i18n audit, static migration audit, api tests, web build (vite).
- FAIL: web tests — in the first run PASS, in the second 162/164
  (2 failures: landing/register) during parallel changes by another
  package; to recheck after integration. Server build —
  `UNRESOLVED_IMPORT ../prisma/generated/client` (no generated
  Prisma client; without pnpm `db:generate` cannot be run).
  After this run, verify marks the server build without a Prisma client
  as SKIP with this reason instead of FAIL.
- SKIP: db:generate and typecheck (no pnpm), test compose
  validation, migrations from an empty database, integration, e2e (no Docker).

This is the honest state of this environment, not a declaration of RC1 readiness.
A full PASS requires a machine with Docker + pnpm (section below).

## Requires live Docker / target machine (NOT DONE)

1. `docker compose -f docker-compose.test.yml up -d` — service healthchecks,
   including `mailpit readyz`, `wget` in LiveKit, `turnutils_stunclient`
   in coturn, `mcli` in silo (as in docs/production.md — not verified by booting).
2. Migrations from an empty test database + `test:integration` on live services.
3. Test `app` profile: image builds (BuildKit secrets `apps/*/.env`),
   e2e from the host and from the `e2e` profile. Note: the web bundle in the app profile has
   `VITE_SERVER_URL=http://localhost:3300` (host browser); e2e
   in the Playwright container needs a build with `VITE_SERVER_URL=http://server:3000`.
4. Production: `setup.sh` → env-check → `deploy.sh` on a VPS, Caddy
   certificates, migrations with a one-off server container
   (`prisma migrate deploy` from the image), backup/restore in docker mode,
   rollback.
5. LiveKit/TURN calls between networks, SMTP to a real mailbox,
   upload via `files.*`, passkeys on HTTPS.
6. mailpit/caddy/playwright image tags at first pull (above).
7. CI (GitHub Actions) after billing is unblocked — the workflow exists,
   it was not run in RC1.
