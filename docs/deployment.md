# Deployment, backups, and rollback

Status as of 2026-12-16 (Stage Beta 7): the procedures described below are
ready as code and documentation, but **have not been performed on a live
environment** as part of this stage (no Docker/database in the authoring
environment). The architecture and services are described in
[production.md](production.md); the closed-beta criteria are in
[beta-readiness.md](beta-readiness.md).

## Deployment order (every deploy)

1. **Backup before the deploy** (see below), especially before migrations.
2. Fetch the code, install dependencies: `pnpm install --frozen-lockfile`.
3. Generate the Prisma client: `pnpm db:generate`.
4. Apply migrations: `pnpm db:migrate` (in production,
   `prisma migrate deploy` in `packages/db`). Migrations are additive; the list of
   unapplied ones is in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).
   For the beta, `20261216070000_beta_launch` is required **before**
   enabling `BETA_INVITE_ONLY`.
5. Build: `pnpm build` (web + server).
6. Start/restart the server and web (docker compose: `pnpm docker:up`).
7. **Post-deploy verification:**
   - `GET /health` on the server: `status: "ok"`, and `services` shows
     `database/redis/storage/jobs` as `ok` or `not_configured` (optional
     services). An `error` for a configured service = a problem.
   - Log in with a test account, send a post and a message.
   - Check the admin panel (Beta tab: statistics, codes, feedback).
   - Client and server errors land in admin → Errors (`ErrorLog`, sources
     `client`/`trpc`/`http`).

## Environment variables (beta)

| Variable | Meaning |
|---|---|
| `BETA_INVITE_ONLY` | `true` = registration only with an invite code. New OAuth accounts are then blocked; existing ones log in normally. Disabled by default. |
| `ADMIN_EMAILS` | Admin bootstrap (including beta-code management). |
| `SMTP_HOST`, `SMTP_FROM`, … | Sending waitlist codes; without SMTP, the code shows in the panel for manual delivery. |
| `REDIS_URL` | Realtime between instances; `/health` reports `not_configured` without it. |
| `S3_BUCKET`, `S3_ENDPOINT`, … | Uploads; `/health` checks endpoint reachability (HEAD, without credentials). |

Full list: `.env.example`. Keep secrets outside the repo.

## Backups

```bash
DATABASE_URL=postgres://... scripts/backup.sh [directory]
# -> backups/incommon-<UTC>.dump + .sha256, retention BACKUP_RETENTION_DAYS (default 14)
```

- Custom `pg_dump` format (compression, selective restore), `--no-owner`.
- Requires `pg_dump` (the postgresql-client package) at a version ≥ the
  server version.
- Schedule (cron example, daily 03:17 UTC):

  ```cron
  17 3 * * * cd /srv/incommon && DATABASE_URL=... scripts/backup.sh /srv/backups >> /var/log/incommon-backup.log 2>&1
  ```

- Keep copies **off the application host**, encrypted and with limited
  access — the dump contains all user data. A backup on the same disk alone
  does not protect against losing the host.
- Back up S3/MinIO files separately (bucket replication / `mc mirror`); the
  database dump contains only URLs.

### Restore and backup testing

```bash
# Test on a scratch database (not production!):
createdb incommon_restore_test
DATABASE_URL=postgres://.../incommon_restore_test RESTORE_YES=1 \
  scripts/restore.sh backups/incommon-<stamp>.dump
psql "$DATABASE_URL" -c 'select count(*) from "user";'
```

- `scripts/restore.sh` verifies the checksum, asks for confirmation
  (unless `RESTORE_YES=1`), and runs `pg_restore --clean --if-exists` — it
  **overwrites** objects in the target database.
- Test a restore at least once a month and after every change to the backup
  procedure; record the date and result (checklist in beta-readiness).
- Production restore: stop the application, restore, apply migrations newer
  than the dump (`pnpm db:migrate`), start it, verify `/health`.

## Rollback

Principle: code first, the database only as a last resort (migrations are
additive, so older code usually works on a newer schema).

1. **Code rollback:** go back to the previous commit/image and restart.
   Additive migrations (new tables/columns with defaults) do not disturb
   older code.
2. **Disabling the beta without a deploy:** `BETA_INVITE_ONLY=false` + a
   server restart opens registration; codes and badges stay in the database.
3. **Maintenance mode:** the `maintenance` flag in the admin panel (Flags)
   blocks API traffic for the duration of the work.
4. **Database rollback (last resort):** restore from the pre-deploy backup
   following the procedure above. It loses data written after the backup —
   the owner's decision, not an automatic action.
5. After a rollback, verify `/health`, login, and the admin panel; record
   the cause and the scope of data loss, if any occurred.

## Monitoring

- `GET /health` — suitable for an uptime check every 1–5 min; alert on
  HTTP 503 (database) and on `status: "degraded"` (a configured service
  went down).
- `ErrorLog` (admin → Errors): tRPC/HTTP errors and client errors
  (`source: "client"`, deduplicated and rate-limited, without query
  strings).
- Server logs (Fastify) — rotation on the host/compose side.
- No external APM/Sentry at this stage; `reportClientError` is the place
  where one can be plugged in later.
