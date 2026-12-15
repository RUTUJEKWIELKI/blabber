# START HERE — incommon from scratch

Instructions for someone who is not an administrator. Go in order.
Every command is ready to copy. Where something can go wrong, it says
what to check.

> **Security in one sentence:** values from `.env.example` files
> are public and for development — on an internet-facing server
> **never** leave them in place; the `env-check` script will refuse to deploy with them,
> but you are responsible for the secrets.

## 0. What it is and what it consists of

incommon is a microblog with chat, calls and live rooms. It consists of:

| Component | What for | Locally | Production |
|---|---|---|---|
| web | the page in the browser | http://localhost:3001 | https://app.twojadomena.pl |
| server (API) | logic, auth, chat | http://localhost:3000 | https://api.twojadomena.pl |
| Postgres | database | Docker :5432 | container, no public port |
| Redis | realtime, room state | Docker :6379 | container |
| MinIO/Silo | photos and files (S3) | Docker :9000 | https://files.twojadomena.pl |
| LiveKit | group calls, live | Docker :7880 | wss://live.twojadomena.pl |
| coturn (TURN) | 1:1 calls behind NAT | Docker :3478 | turn.twojadomena.pl |
| Mailpit | test mailbox | tests only :58025 | — (real SMTP) |
| Caddy | HTTPS (certificates) | — | ports 80/443 |

Without Redis/MinIO/LiveKit the application works in a limited scope
(features will report "not configured"). Without Postgres it does not work at all.

## 1. Locally on your computer (Linux/macOS)

Requirements: Node 22 or 24 LTS, pnpm 12, Docker, git.

```bash
git clone <repo-address> incommon
cd incommon
corepack enable && corepack prepare pnpm@12.26.0 --activate   # if pnpm is missing
pnpm install
pnpm setup:local        # checks + creates .env from the example (will not overwrite an existing one)
pnpm dev:full           # Docker infra + migrations + web and server
```

Open http://localhost:3001 and register an account.

`pnpm dev:full` does the following in order: `docker compose up -d` (Postgres, Redis,
MinIO, LiveKit, coturn), waits for the database, generates the Prisma client, applies
migrations (`prisma migrate deploy`) and starts `pnpm dev`. Ctrl+C ends
the application; the infra stays — stop it with `docker compose down`
(data stays in volumes; `down -v` deletes local data!).

Without Docker: set `DATABASE_URL` in `.env` to an existing Postgres database
and run `pnpm dev:full` — the application itself will start with a warning,
and photos/calls will be unavailable until you set up MinIO/LiveKit.

### First admin locally

In `.env` set `ADMIN_EMAILS=your@email.com`, restart the server
(Ctrl+C and `pnpm dev:full`), register/log in to an account with that address.
The admin role is granted automatically at login; the admin panel
will appear in the application.

## 2. Windows

1. Install: Node LTS (nodejs.org), Git for Windows, Docker Desktop
   (with the WSL2 backend). Start Docker Desktop and wait until it is
   "running".
2. PowerShell in the repo folder:

```powershell
Set-ExecutionPolicy -Scope Process Bypass   # only for this session, if scripts are blocked
corepack enable
corepack prepare pnpm@12.26.0 --activate
pnpm install
.\scripts\setup.ps1        # checks + .env
pnpm dev:full
```

Node scripts (`setup:local`, `dev:full`, `verify:all`, …) work the same
on Windows. `.sh` scripts (deploy/backup) are for a Linux server —
on Windows use them through WSL2 or Git Bash if you must.

Common problems on Windows: Docker Desktop turned off (a message
about the daemon), port 5432 taken by a local Postgres (change
`POSTGRES_PORT` in `.env` and the port in `DATABASE_URL`), antivirus blocking
node_modules (exclude the repo folder).

## 3. Database and migrations

- Migrations are files in `packages/db/prisma/migrations/` — **do not edit**
  applied migrations.
- Applying them on a running database: `pnpm dev:full` does the same;
  manually:

```bash
pnpm db:generate                                   # Prisma client (downloads the engine from the network)
pnpm --filter @blabber/db exec prisma migrate deploy
pnpm --filter @blabber/db exec prisma migrate status
```

- `pnpm db:push` only for local experiments — it bypasses migrations,
  do not use it on a database you care about.
- Viewing data: `pnpm db:studio`.
- Verifying migrations from an empty database (requires Docker):
  `pnpm verify:all` (test environment) or `./scripts/verify-migrations.sh`.

## 4. Mail: Mailpit locally, SMTP in production

Without mail the application works, but verification/password reset
and beta invitation emails **do not go out** (links end up in the server logs/panel).

Locally/in tests Mailpit collects emails in the browser:

```bash
docker compose -f docker-compose.test.yml up -d mailpit
# UI: http://localhost:58025   SMTP from the host: localhost:51025
```

In `.env` set `SMTP_HOST=localhost`, `SMTP_PORT=51025`,
`SMTP_FROM=incommon <no-reply@localhost>`, restart the server
and send e.g. a password reset — the email will appear in Mailpit.

In production you need a real SMTP provider (e.g. a mailbox
at your domain registrar or a transactional service). Set `SMTP_HOST`,
`SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` with an address
in your domain and configure SPF/DKIM/DMARC records at the registrar
for that domain — without them emails will end up in spam. After setting it up, send
a test password reset to your own address and check the mailbox (and spam).

## 5. Photos and files (S3 / MinIO)

Locally MinIO from compose works right away: the `assets` bucket is created by
`minio-init`, console: http://localhost:9001 (credentials from `.env`,
`MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`). Uploading a photo in a post
should work without additional configuration.

In production files are served by the domain `files.twojadomena.pl` through Caddy.
Key variables (`.env.production`): `S3_ENDPOINT=https://files...`,
`S3_PUBLIC_URL=https://files.../assets`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`. The endpoint must be public, because the browser
sends the file directly to S3 via a signed link (presigned PUT) —
an internal address `http://minio:9000` will break the signatures. Only the
`uploads/*` prefix is publicly readable; the rest of the bucket is private.

You can also use an external S3 (Cloudflare R2, AWS, Supabase):
set the provider's endpoint/region/keys and the bucket CORS to the application
origin (`CORS_ORIGIN`, methods GET/PUT/HEAD). Details: docs/uploads.md.

## 6. Domain and HTTPS

You need a domain and a server (VPS) with a public IP. At the registrar
add A records (and AAAA if you have IPv6) pointing to the server:

```
app.twojadomena.pl    -> server IP
api.twojadomena.pl    -> server IP
live.twojadomena.pl   -> server IP
files.twojadomena.pl  -> server IP
turn.twojadomena.pl   -> server IP
```

HTTPS certificates are handled by Caddy automatically (Let's Encrypt) —
you do not have to buy or renew anything manually. Conditions: DNS already points
to the server and ports 80/443 are open. The first certificate fetch
usually takes a dozen or so seconds after startup.

## 7. Video: LiveKit and TURN

Group calls and live rooms go through LiveKit (SFU), 1:1 calls
through WebRTC with a coturn relay. Media **do not pass** through the application
server or Caddy — the browser connects over UDP directly.

On the server firewall open:

```
80/tcp, 443/tcp+udp        Caddy (HTTPS)
3478/udp+tcp               coturn (TURN)
5349/tcp                   coturn TURNS (requires certificates, optional)
7881/tcp                   LiveKit RTC/TCP (fallback)
50000-50100/udp            LiveKit media
49152-49252/udp            coturn relay
```

In `.env.production`: `LIVEKIT_URL=wss://live.twojadomena.pl`,
`TURN_URLS=turn:turn.twojadomena.pl:3478?transport=udp,...`,
`TURN_REALM=turn.twojadomena.pl`, `TURN_EXTERNAL_IP=<public IP>`.
Without a correct `TURN_EXTERNAL_IP` and open UDP, calls will work
only on the same network — this is the most common cause of "works for me,
not for the tester". Always test from two different networks (e.g. a phone on
mobile data + a computer).

## 8. Deploying to a VPS step by step

Requirements: a VPS with Linux (e.g. Ubuntu/Debian), Docker Engine + the
compose v2 plugin, Node 22/24 (for scripts), git, a domain from section 6.
Minimum for the beta: 2 vCPU / 4 GB RAM / 40 GB disk (building images is
heavy; with 2 GB RAM add swap).

```bash
# on the server
git clone <repo-address> incommon && cd incommon
./scripts/setup.sh                 # creates .env.production and apps/*/.env
nano .env.production               # domains, secrets, ADMIN_EMAILS, SMTP, TURN_EXTERNAL_IP
./scripts/setup.sh --sync-env      # copy the filled-in env to apps/*/.env
node scripts/env-check.mjs --production
./scripts/deploy.sh                # backup, build, migrations, start, healthcheck
```

Generate secrets like this (each one different): `openssl rand -base64 32`.
`env-check` will refuse if you leave placeholders, dev passwords or
localhost in public addresses — fix what it prints.

After deploying, check:

```bash
./scripts/healthcheck.sh http://127.0.0.1:3000
./scripts/doctor.sh --production
docker compose -f docker-compose.production.yml --env-file .env.production ps
```

Open https://app.twojadomena.pl, register an account from the
`ADMIN_EMAILS` address, check the admin panel. If the page does not work:
`docker compose ... logs --tail=100 server web caddy`.

## 9. Updates

```bash
cd incommon
git pull
./scripts/deploy.sh        # it makes a backup before migrations itself
```

Deploy builds new images, applies migrations and restarts services.
A short downtime is normal. If something breaks, deploy
will print logs and a rollback hint:

```bash
./scripts/rollback.sh <previous-commit-or-tag>
```

Rollback reverts the code; the database stays (migrations are additive). Restoring the database
from a backup is a last resort: `./scripts/rollback.sh <ref> --db-dump=backups/...`
— you lose data saved after the backup.

## 10. Backup and restore

Database backup (production, database without a host port — docker mode):

```bash
BACKUP_MODE=docker ENV_FILE=.env.production ./scripts/backup.sh
# -> backups/incommon-<date>.dump + .sha256, 14-day retention
```

Daily at 03:17 (cron: `crontab -e`):

```cron
17 3 * * * cd /srv/incommon && BACKUP_MODE=docker ENV_FILE=.env.production ./scripts/backup.sh >> backups/backup.log 2>&1
```

Rules: keep copies **off the server** (another host/cloud), encrypted —
the dump contains all user data. Back up photo files (MinIO)
separately (e.g. `mcli mirror`), because the database dump only has their addresses.

Restore test (do it monthly, on a test database — never straight on production):

```bash
docker compose -f docker-compose.test.yml up -d postgres
DATABASE_URL=postgresql://blabber_test:blabber-test-password@localhost:55432/blabber_test \
  ./scripts/restore.sh backups/incommon-<date>.dump
```

Production restore: stop the application, restore, apply migrations,
start, check `/health`. The script asks you to type `RESTORE` —
that is intentional, because it overwrites data.

## 11. Inviting testers (closed beta)

1. In `.env.production` set `BETA_INVITE_ONLY=true` and deploy
   (the `beta_launch` migration must be applied — deploy does it itself).
2. Admin panel → Beta: create invitation codes (usage limit, validity)
   or invite from the waitlist. Link: `/register?invite=BETA-XXXXX-XXXXX`.
3. Without SMTP you pass the code manually; with SMTP an invitation from the
   waitlist goes out by email.
4. Tester feedback ends up in the admin panel → Beta. Decide who reviews it and how
   often.
5. Before invitations beyond friends: publish a privacy policy
   and terms, and tell testers plainly that DMs **do not have E2EE yet**
   (the server sees message content).
6. Readiness criteria: `pnpm beta:check` + docs/beta-readiness.md.

Demo/sample data (locally/in tests only, never in production
with real users): `pnpm seed:demo`.

## 12. Verification and tests

```bash
pnpm verify:all           # i18n, migrations, typecheck, unit, build; with Docker also integration+e2e
pnpm test:integration     # live services (test or dev); without services: SKIP with instructions
pnpm test:e2e             # Playwright; requires a running web
pnpm test:accessibility   # static checks + Playwright/axe, if available
pnpm test:load            # light load test of /health (localhost only without --allow-remote)
pnpm beta:check           # beta criteria checklist PASS/FAIL/SKIP
pnpm doctor               # diagnostics of tools/env/services (without secrets)
```

**SKIP means "not done"**, not "passed". Read the summary,
not just the exit code. Test environment from scratch:

```bash
docker compose -f docker-compose.test.yml --profile app up -d --build
E2E_BASE_URL=http://localhost:3301 pnpm test:e2e
docker compose -f docker-compose.test.yml down -v   # cleanup with test data
```

## 13. Problems — quick diagnostics

Start with `pnpm doctor` (locally) or `./scripts/doctor.sh --production`
(server) and the logs: `docker compose logs --tail=100 <service>`.

| Symptom | Likely cause | What to do |
|---|---|---|
| `dev:full`: Docker unavailable | Docker Desktop/service turned off | Start Docker; `docker info` must respond |
| Port taken (5432/3000/3001) | Another service on the port | Change the port in `.env` (and in `DATABASE_URL`) or stop that service |
| Migrations fail | Wrong `DATABASE_URL`, database did not come up | `docker compose ps`, postgres logs; check password/port |
| `db:generate` fails | No network to download the Prisma engine | Retry with network; typecheck without the Prisma client is SKIP, not PASS |
| Page works, login does not | `BETTER_AUTH_URL`/`CORS_ORIGIN` do not match the addresses | They must be exactly the public https origins; after changing, restart/deploy |
| Photos do not upload | Internal S3 endpoint, CORS, keys | `S3_ENDPOINT` public (files.*); check minio logs and the browser console |
| Emails do not arrive | No SMTP or spam (SPF/DKIM) | Locally Mailpit; production: SMTP + DNS records, check spam |
| Calls work only on LAN | UDP closed, no `TURN_EXTERNAL_IP` | Open the UDP ranges, set the public IP, test from another network |
| Caddy has no certificate | DNS does not point to the server, port 80 closed | Check A records and the firewall; caddy logs |
| `/health` degraded | One of the services is `error` | The JSON shows which one; logs of that service |
| `SCHEMA_MISMATCH` / missing twoFactor, passkey tables | Migrations not applied or `auth:generate` overwrote the schema | `git checkout -- packages/db/prisma/schema/auth.prisma`, then `pnpm db:generate` and `pnpm --filter @blabber/db exec prisma migrate deploy`. Do NOT copy the generated auth schema over `auth.prisma` |
| Beta: registration rejected | `BETA_INVITE_ONLY=true` without a code | That is intended — generate a code in the Beta panel |

## 14. Security warnings (read this)

- **Secrets only in `.env.production`** (chmod 600), outside the repo,
  with a copy in a password manager. Never paste them into chat/issues.
- Dev passwords from `.env.example` are public. `env-check` rejects them,
  but it does not replace thinking: after deploying, check `pnpm beta:check`.
- Postgres/Redis/MinIO console ports are not exposed publicly
  in the production compose — do not add them "just for a moment" without a firewall.
  MinIO console: SSH tunnel `ssh -L 9001:127.0.0.1:9001 server`.
- A backup without a tested restore is not a backup. Test monthly.
- Update the system and images (`*_IMAGE` in env) deliberately, after a backup;
  do not use `latest` tags.
- DMs do not have E2EE. Do not promise testers encryption that does not exist.
- Protect the admin account with a strong password; `ADMIN_EMAILS` is a bootstrap —
  after creating admins, consider removing the addresses from env.

More: docs/production.md (architecture), docs/deployment.md
(backup/rollback), docs/beta-readiness.md (criteria), docs/rc1-verify.md
(what was verified in RC1 and what requires live Docker).
