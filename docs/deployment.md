# Deployment, backups, and rollback

Use this as a staging runbook, not as evidence of a successful
deployment. Read the [service topology](production.md) and the
[closed-beta criteria](beta-readiness.md). Record the current revision,
the target revision and the owner of the rollback decision.

## Choose a database and build target

**Check transport before deploying.** The app's
[PrismaNeon adapter](../packages/db/src/index.ts) expects a Neon-compatible
endpoint. [Production Compose](../docker-compose.production.yml) builds
a URL for a stock PostgreSQL container. The stock stack is not sufficient
by itself. Do not open it to users until the runtime and migration
connections both work against the same target. The CI-only loopback
adapter is not a production fix.

- **Managed database:** set `DATABASE_URL` for the runtime and, if
  needed, `DATABASE_URL_UNPOOLED` for the migration job. Verify the
  target on both. Use the provider's backup process or a direct
  PostgreSQL connection for `pg_dump`.
- **Compose:** make the runtime transport compatible first. If you point
  the API at an external database, the deployment script's local
  PostgreSQL backup is **not** a backup of that database. Verify the
  active database independently before any migration.
- **Docs:** publish [Fumadocs](../apps/fumadocs/README.md) separately.
  The SPA fallback in [vercel.json](../vercel.json) is not a docs deployment.

## Before switching traffic

1. Restrict access, provision a controlled administrator and back up the
   current database and objects. Verify a restore on isolated infrastructure.
2. Review migration SQL for compatibility with the current and previous
   revisions. The bot routes require `20261217040000_bot_tokens`.
   Invite-only registration requires `20261216070000_beta_launch`.
3. Set public HTTPS origins, private credentials and feature flags.
   Review the [configuration guide](../apps/fumadocs/content/docs/architecture.mdx).
   Avoid application defaults and examples on public hosts.
4. Build and verify the target version. Apply migrations **once** against
   the intended database before the new server receives requests.

### Configured build and migration host

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm build
pnpm --filter @blabber/db exec prisma migrate deploy
pnpm --filter @blabber/db exec prisma migrate status
```

Do not use `pnpm db:migrate` (it runs `migrate dev`), `db:push` or
reset commands in production. Deploy the built artifacts via your host
only when the migration status is current.

### Compose deployment path

Use a dedicated Linux checkout. Inspect the scripts and the configured
database first. The deploy script calls other scripts directly; on a
checkout without executable bits, grant execution locally before use.

```bash
chmod u+x scripts/{setup,deploy,backup,restore,rollback,healthcheck,doctor}.sh
./scripts/setup.sh
```

Edit `.env.production`, replace placeholders and all secrets, and set
the public hostnames. Keep the file owner-readable only and out of Git.
Backup and restore scripts **source** `ENV_FILE` as shell input: use
a trusted file with shell-safe quoting (in particular `SMTP_FROM` and
URLs). Check that passwords interpolated directly into URLs are URL-safe.
`--sync-env` overwrites `apps/server/.env` and `apps/web/.env`; never
use this on a workstation holding other app configurations.

```bash
./scripts/setup.sh --sync-env
node scripts/env-check.mjs --production
docker compose -f docker-compose.production.yml --env-file .env.production config -q
```

After all preflight checks, `./scripts/deploy.sh` builds the production
stack, applies migrations from a one-off server container, starts the
services and checks health. It attempts a local backup only if the
Compose database is running. Do not run a separate migration job in
parallel. `pnpm docker:up` targets the **development** Compose file.

### Post-deploy checks

Check `GET /health` on the public API origin, not just the proxy.
Verify the expected revision, `services.database: "ok"` and every
configured dependency. Test sign-in, a post and reply, a message and a
read-only bot token that is then revoked. Exercise the beta gate and
check SMTP delivery separately. See [verification](verification.md).
Do not admit users until these checks pass.

## Environment variables (beta)

| Variable | Meaning |
|---|---|
| `BETA_INVITE_ONLY` | `true` = registration only with an invite code. New OAuth accounts are then blocked; existing ones log in normally. Off if unset. The production template sets it to `true`. |
| `ADMIN_EMAILS` | Admin bootstrap for verified email addresses only (including beta-code management). |
| `SMTP_HOST`, `SMTP_FROM`, … | Sending waitlist codes; without SMTP, the code shows in the panel for manual delivery. |
| `REDIS_URL` | Realtime between instances; `/health` reports `not_configured` without it. |
| `S3_BUCKET`, `S3_ENDPOINT`, … | Uploads; `/health` checks endpoint reachability (HEAD, without credentials). |

For Compose settings see [the production template](../.env.production.example).

## Backups

Use an encrypted, access-controlled location outside your checkout.
For a host connection, inject `DATABASE_URL` from a secret manager
into the backup process. For a database that is actually running inside
the production stack, use the Docker command instead:

```bash
# Host connection:
bash scripts/backup.sh /srv/backups/incommon

# Or local production Compose database:
BACKUP_MODE=docker ENV_FILE=.env.production bash scripts/backup.sh /srv/backups/incommon
```

- Custom `pg_dump` format (compression, selective restore), `--no-owner`.
  Each run privately stages its own randomly suffixed archive, publishes
  the SHA-256 sidecar first, then renames the completed dump into place.
  Install `sha256sum` or `shasum` on the host. Keep both files together.
- Requires `pg_dump` (the postgresql-client package) at a version ≥ the
  server version.
- Schedule (cron example, 03:17 in the scheduler’s timezone; inject the
  host database URL securely in the job environment):

  ```cron
  17 3 * * * cd /srv/incommon && bash scripts/backup.sh /srv/backups/incommon >> /var/log/incommon-backup.log 2>&1
  ```

- Keep copies **off the application host**, encrypted and with limited
  access — the dump contains all user data. A backup on the same disk alone
  does not protect against losing the host.
- Back up S3/MinIO files separately (bucket replication / `mc mirror`); the
  database dump contains only URLs.

### Restore and backup testing

Create an **empty, disposable** database first. Set `SCRATCH_DATABASE_URL`
to its connection URL and `DUMP` to the path of a verified dump. Use a
fresh shell without production overrides and check the target by name
before confirming.

```bash
(
  set -e
  unset ENV_FILE RESTORE_YES
  export BACKUP_MODE=host
  export DATABASE_URL="${SCRATCH_DATABASE_URL:?Set a disposable restore target}"
  psql "$DATABASE_URL" -c 'select current_database();'
  bash scripts/restore.sh "${DUMP:?Select the verified dump file}" &&
    psql "$DATABASE_URL" -c 'select count(*) from "user";'
)
```

- `scripts/restore.sh` requires a matching `.dump.sha256` sidecar and asks
  for confirmation unless `RESTORE_YES=1`. For a legacy backup without a
  sidecar, recover its digest from independently trusted records first.
  A checksum alone cannot authenticate an untrusted backup.
- `pg_restore --clean --if-exists --single-transaction --exit-on-error`
  **overwrites** target objects on success but rolls back cleanup and
  restoration together on error. Keep writers offline and allow sufficient
  locks and free space for the entire transaction.
- Run `bash scripts/backup-restore.test.sh` for offline wrapper checks.
  This does not replace the real scratch restore above.
- Test a restore at least once a month and after every change to the backup
  procedure; record the date and result (checklist in beta-readiness).
- Production restore: stop the application, restore, apply migrations newer
  than the dump (`prisma migrate deploy`), start it, verify `/health`.
  A restore can resurrect revoked tokens and old sessions. Reconcile or
  revoke them before serving traffic.

## Rollback

1. Pause rollout. Restrict traffic and background writes as needed.
2. Check schema compatibility before starting a previous image. Do not
   assume every migration is additive. Preserve the current database
   before any destructive recovery step.
3. Keep `BETA_INVITE_ONLY=true` during a closed beta. Disabling it opens
   registration; it does not roll back a release.
4. Restore the pre-deploy backup only as a last resort with explicit
   approval for loss of newer writes. Follow the recovery steps above.
5. Repeat health, authentication, authorization and data checks. Record
   the affected revision, cause and scope of any data loss.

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
