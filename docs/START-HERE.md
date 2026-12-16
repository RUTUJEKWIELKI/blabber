# Start here: incommon

The repository is called **blabber**. Choose the smallest environment
that exercises your change:

- **Read or edit the site:** [Fumadocs](../apps/fumadocs/README.md)
  runs at [localhost:4000/docs](http://localhost:4000/docs), without
  application credentials or a database.
- **Run the app:** follow the [quickstart](../apps/fumadocs/content/docs/quickstart.mdx)
  for installation, the server and web env files, migrations, start
  commands and sign-in. Use a disposable Neon-compatible database.
- **Build an integration:** get a token in **Developer settings** (`/developers`),
  [run a read-only bot](../apps/fumadocs/content/docs/first-bot.mdx),
  then see [Bot API v1](../apps/fumadocs/content/docs/bot-api.mdx).
  Use a separate credential, not an account password or session cookie.
- **Change discovery:** read [feed ranking](../apps/fumadocs/content/docs/ranking.mdx)
  and run the [verification checklist](verification.md).
- **Run a beta:** review [deployment](deployment.md), [service topology](production.md)
  and [the beta checklist](beta-readiness.md) before giving out invitations.

## Paths and ports

| Component | Local address | Configuration |
| --- | --- | --- |
| React web | [localhost:3001](http://localhost:3001) | [Web schema](../apps/web/.env.schema), `apps/web/.env` |
| Fastify API | [localhost:3000/health](http://localhost:3000/health) | [Server schema](../apps/server/.env.schema), `apps/server/.env` |
| Prisma CLI | Database selected by [prisma.config.ts](../packages/db/prisma.config.ts) | `DATABASE_URL_UNPOOLED` first, then `DATABASE_URL` |
| Next.js docs | [localhost:4000/docs](http://localhost:4000/docs) | [Docs app](../apps/fumadocs/README.md) |
| Optional local services | Redis 6379, S3 9000, console 9001, LiveKit 7880, TURN 3478 | [Development Compose](../docker-compose.yml), root `.env` |

`pnpm setup:local` only creates a root `.env` if missing. It never writes
the two app files. The full-stack shortcut `pnpm dev:full` loads the
root env, can launch Compose and applies migrations automatically. Its
dev commands also reference a shared root `.env.local`. Do not mix it
with the two-terminal quickstart unless you have checked **every**
database setting and know which services will start.

The [runtime adapter](../packages/db/src/index.ts) speaks Neon's
WebSocket protocol. A stock PostgreSQL container alone does not provide
that transport. A CLI connection and a successful `SELECT 1` through the
application are different tests. Verify both.

### Windows

Use Node.js 24, Git for Windows and the pinned pnpm version. The
quickstart commands work from PowerShell; install Docker Desktop with
WSL2 only if you need Compose. For the deployment scripts use a Linux
environment with Bash. If a port is occupied, stop the conflicting
process or change both the service's port and its consumer's URL.
Do not disable execution policy or antivirus to work around setup issues.

## Optional services for local testing

Start only what you need on a trusted local machine. The development
examples contain **public** credentials and may publish service ports.
Do not expose them on an untrusted network. Copy the relevant service
settings from the [local example](../.env.example) to your API environment
only after reviewing them. Restart the API after changing the settings.

### Mail

```bash
docker compose -f docker-compose.test.yml up -d mailpit
```

Set these development-only values in `apps/server/.env`:

```dotenv
SMTP_HOST=localhost
SMTP_PORT=51025
SMTP_FROM="incommon <no-reply@example.com>"
SMTP_SECURE=false
```

Trigger a reset for your test account. Inspect
[Mailpit](http://localhost:58025). The server does not log the link.
For real email, configure the provider's SMTP settings and verify the
sending domain. Treat logs and reset links as sensitive.

### Redis and S3

```bash
docker compose up -d redis minio minio-init
docker compose ps
docker compose logs --tail=50 minio-init
```

Check that the configured bucket exists and that the browser can
PUT a signed upload. `S3_ENDPOINT` must resolve from the browser,
not just inside Docker. Keep browser origins and bucket CORS aligned.
See [uploads](uploads.md) for bucket permissions. With `REDIS_URL`
configured, verify an event reaches a subscriber on a second API
instance before relying on cross-instance delivery.

### Calls

Group media requires LiveKit. TURN helps 1:1 calls across restrictive
networks. Set the public LiveKit URL, credentials and TURN values from
the [service guide](production.md) and test with two browsers on
different networks. Checking a local room alone does not exercise NAT
or firewall rules.

To stop a stack, run `docker compose down` with the same project and
file options you used to start it. Do not add `-v` unless you intend to
delete the associated volumes.

## First admin and closed beta

1. While access is restricted, create an account at an address you
   control and verify the address. Set `ADMIN_EMAILS` in the **API** environment and restart.
   Confirm access to `/admin` with that account. The environment
   override does not persist to the database. Check stored
   [administrator roles](admin.md) before removing it.
2. Apply the tracked migrations, including `20261216070000_beta_launch`.
   Set `BETA_INVITE_ONLY=true` and restart. In Admin → Beta, create a
   single-use invitation. Treat the invitation URL as a secret.
3. Confirm a fresh registration without a code is rejected, a registration
   with the code works and reusing it fails. Check delivery before
   inviting a waitlist and assign someone to review feedback.
4. Tell testers that DMs are stored server-side and are **not
   end-to-end encrypted**. Check policies, backups and recovery with the
   [beta checklist](beta-readiness.md).

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Prisma or Varlock reports missing configuration | Check the two app env files, inherited shell variables and [schemas](../apps/server/.env.schema). Run `pnpm env:generate` after changing schemas. |
| Migrations pass, API returns `503` | Test the runtime database transport, host, TLS and credentials. Check that the migration URL and runtime URL identify the same database. |
| Login or bot token creation fails | Compare the actual browser origin, `CORS_ORIGIN`, `BETTER_AUTH_URL` and `VITE_SERVER_URL`. Do not mix localhost and 127.0.0.1. |
| `/health` returns `200` but a feature is unavailable | Inspect `status` and `services`. A configured failure can be `degraded`; an unused service can be `not_configured`. |
| The schema is missing tables | Check `prisma migrate status`. Never replace the hand-maintained auth schema with `docs/generated/auth-reference.prisma`. |
| `/docs` shows the social app | Use the docs service on port 4000, not the SPA or Fastify origin. See [hosting](../apps/fumadocs/README.md). |

Run `pnpm doctor` for environment diagnostics. Sanitize logs before
sharing them. For deployment, backups and rollback use the
[runbook](deployment.md), not local dev commands.
