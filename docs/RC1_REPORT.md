# incommon Beta RC1 — report

Base: `b752e33` + CI `6667809`. Execution environment: no Docker,
Postgres, Redis, MinIO or live browsers; Prisma engine unavailable.
That is why **nothing has the ✅ status** — ✅ requires end-to-end evidence, which cannot
be produced here. GitHub Actions is still blocked by account billing
(run #1 did not start); RC1 removes verification's dependence on CI through
the local `pnpm verify:all` path.

## Statuses per area

| Area | Status | Evidence / limitation |
|---|---|---|
| Local verification (`setup:local`, `dev:full`, `verify:all`, `test:integration/e2e/load/accessibility`, `beta:check`, `doctor`, `healthcheck`) | 🟡 | Cross-platform Node scripts; `beta:check` here: PASS=11 FAIL=0 SKIP=12; `verify:all` reports SKIP with reasons instead of a false success. A full pass requires Docker |
| `docker-compose.test.yml` (Postgres, Redis-auth, Silo/MinIO, Mailpit, LiveKit, coturn, app/e2e profiles) | 🟡 | YAML validated, pins and healthchecks; boot not verified |
| Atomic invitations + reservations + expiry | 🟡 | Conditional claim before the account, 15 min TTL, race test for the last spot; migration `20261217010000_rc1_backend` not applied |
| Redis rate limits + fallback | 🟡 | Lua INCR/PEXPIRE, 250 ms timeout, breaker; live Redis not verified |
| Email queue and notification retries | 🟡 | `email` job/push retry with backoff; live SMTP/push not verified |
| S3 doctor / private attachments | 🟡 | HeadBucket, presign, detection of a public `private/`; bucket policy on the operator's side |
| Service failures, circuit breaker, degradation | 🟡 | Timeouts and breakers for Redis/SMTP/S3/LiveKit/GIF/translations; helper tests |
| Scheduler lease, no double execution, graceful shutdown, DB 503 | 🟡 | Atomic claim + heartbeat + fencing, two-instance test on a mock |
| Demo seed (50 users, 500 posts, 1020 interactions) | 🟡 | Dry-run and guards tested; insert and demo account login require a database after `db:generate` |
| E2E scenarios A–H + Playwright visual audit | 🟡 | 204 tests, e2e `tsc` 0 errors, `--list` OK; **no scenario executed** |
| Static visual audit (5 resolutions, themes, languages) | 🟠 | 34 files of CSS/contrast fixes; requires a live render (list in `docs/rc1-visual-audit.md`) |
| One-command deployment (production compose, Caddy HTTPS, setup/deploy/rollback/backup/restore/doctor .sh/.ps1) | 🟡 | `bash -n` OK, YAML OK; deployment to a VPS not verified |
| Admin monitoring (services, API metrics, SSE, queues, errors, migrations, env without secrets) | 🟡 | Real probes and per-instance metrics; live services not verified |
| `docs/START-HERE.md` (non-admin) | 🟡 | Complete instructions; to be walked through by the owner on Windows/VPS |
| Migrations (16 directories, including the new RC1 one) | 🟡 | Static audit: 0 missing tables/columns/indexes/FKs; from an empty database not verified |
| Lighthouse | 🔴 | **Unmeasured** — no browser; `pnpm lighthouse` prepared |
| Backup and restore | 🟡 | Scripts extended with docker mode, empty backup = error; restore not verified |
| E2EE | 🔴 | A separate project, only `docs/e2ee-plan.md`; no declaration |

## Actual test results (this environment, 2026-12-14)

- Vitest web: **164/164** (19 files).
- API node:test tests: **190/190** (was 167; +13 RC1 backend, +10 monitoring).
- Web `vite build`: OK (warning about a chunk >500 kB, pre-existing).
- `node scripts/check-i18n.mjs`: clean (zero hardcoded, +115 `monitoring.*` keys
  × 6 languages).
- `node scripts/audit-migrations.mjs`: no gaps.
- E2E: `tsc --noEmit -p e2e/tsconfig.json` 0 errors;
  `playwright test --list`: 204 tests / 12 files. Executed: **0**.
- `beta:check`: PASS=11 FAIL=0 SKIP=12 (SKIP = Docker/human criteria).
- Seed: dry-run OK (50/500/1020), refusal guards tested.
- Whole-project typecheck: fails on the missing generated Prisma client
  (environment state); new files without type errors per package.

## Exact commands to run in an environment with Docker

```bash
pnpm setup:local
docker compose -f docker-compose.test.yml up -d
pnpm run db:generate
pnpm verify:all
SEED_DEMO=true pnpm seed:demo
pnpm test:e2e
pnpm test:load
pnpm test:accessibility
pnpm lighthouse
pnpm beta:check
```

Details: `docs/START-HERE.md`, `docs/rc1-verify.md`, `docs/rc1-e2e.md`.

## RC1 limitations and risks

- Accepting a moderation appeal does not restore the post automatically
  (a separate Unhide) — product behavior to be decided.
- API metrics and the SSE counter per instance, in memory.
- Old chat attachments under `uploads/` require an object policy/migration.
- The email payload with the reset link sits in the `job` table until delivery,
  then is cleaned up.
- Image pins (Mailpit, Caddy, Playwright) to be confirmed at the
  first pull; service healthchecks not verified by boot.
- Local Postgres from compose requires `@prisma/adapter-pg` for the seed
  (instructions in `docs/rc1-seed-monitoring.md`).

## Readiness assessment

**RC1 complete in code, not ready to invite testers** until:
a green `verify:all` with Docker, migrations from an empty database, executed
E2E scenarios A–H, a tested backup+restore and HTTPS on staging.
Criteria: `docs/beta-readiness.md`, checked by `pnpm beta:check`.
