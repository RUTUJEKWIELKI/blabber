# RC1 — demo seed and admin monitoring

Two tools for the closed beta: a deterministic demo data set
(`scripts/seed-demo.mjs`) and a monitoring tab in the admin panel
(`monitoring.*` API + UI). Both work on real data; the seed is
local/test only.

## Demo seed

### Safeguards

The script refuses to run, before connecting to the database, when:

- `SEED_DEMO=true` is missing,
- `NODE_ENV=production`,
- `DATABASE_URL` contains `prod`/`production` (no exceptions),
- the host in `DATABASE_URL` is not local (`localhost`, `127.0.0.1`,
  `::1`, `postgres`, `db`, `host.docker.internal`) and
  `SEED_ALLOW_REMOTE=true` is not set (e.g. a dev branch on Neon).

### Usage

```bash
# plan without a database (counts, samples, safeguards verdict)
node scripts/seed-demo.mjs --dry-run

# local database (e.g. docker compose): migrations and client first
pnpm install
pnpm run db:generate
# apply migrations per docs/deployment.md, then:
SEED_DEMO=true DATABASE_URL=postgresql://blabber:…@localhost:5432/blabber \
  node scripts/seed-demo.mjs

# removing just the demo data
SEED_DEMO=true DATABASE_URL=… node scripts/seed-demo.mjs --reset

# a different, but still deterministic set
SEED_DEMO=true DATABASE_URL=… node scripts/seed-demo.mjs --seed=42
```

Adapter note: the generated Prisma client is loaded from
`packages/db/prisma/generated`. For a plain local Postgres the script
uses `@prisma/adapter-pg`, **if it is installed**; otherwise
the repository's Neon adapter, which only works with Neon
endpoints. For seeding a Docker Postgres, install the adapter:
`pnpm --filter @blabber/db add @prisma/adapter-pg` (or seed a Neon dev
branch with `SEED_ALLOW_REMOTE=true`). If the generated client is
in TypeScript that your Node cannot load, run the seed via
tsx: `pnpm --filter @blabber/api exec tsx ../../scripts/seed-demo.mjs`.

### Demo accounts

| Email | Role | Password |
|---|---|---|
| `admin@demo.incommon.local` | admin | `Demo1234!` |
| `moderator@demo.incommon.local` | moderator | `Demo1234!` |
| `user@demo.incommon.local` | user | `Demo1234!` |

`SEED_DEMO_PASSWORD` changes the password. Passwords are hashed with the
`hashPassword` function from `better-auth/crypto` and saved as `credential`
accounts exactly as registration does — sign-in works
right away. The three named accounts have separate hashes; the other demo users
share one hash of the same password (scrypt is deliberately slow).
**Never seed these accounts on an internet-accessible instance.**

### Contents (default seed)

- 50 users (Polish ~60% / English ~40%): names, bio, city, region,
  status, birthdays, some verified and private;
- 500 posts (380 main + 120 replies), including 20 polls
  with votes, quotes, pins, hashtags;
- 1020 interactions: 400 likes, 250 follows, 100 reposts,
  150 bookmarks, 120 replies; ~520 notifications derived from them;
- 25 conversations (15 DM, 6 groups, 4 channels), ~525 messages,
  150 reactions, channel comments; 6 spaces;
- 40 active stories with views, 15 notes;
- 12 events with RSVP, 8 projects with members, a task board
  (todo/doing/done), updates and reports; 10 boards/moments;
- 6 Common Polls with votes, 5 Common Goals with check-ins;
- Common Ground interests (base + extended catalog,
  ~395 assignments), question of the day for today + 6 more with answers,
  a welcome announcement, the "Demo Tester" badge, 3 scheduled Live Rooms;
- operational rows for monitoring: 19 jobs (done/failed/pending
  with `dedupeKey` `demo:…`; pending scheduled 30 days out, the worker will not
  pick them up) and 15 ErrorLog entries with the `[demo] ` prefix.

Generation is deterministic (mulberry32, no faker): the same
seed and the same time give an identical plan, and row identifiers
are fixed (`demo-user-001`, `demo-post-0001`, …).

### Idempotency and cleanup

The demo data marker is the `@demo.incommon.local` addresses. A normal
run first removes the previous demo set (side tables without
FK to `User` explicitly, the rest by cascade from deleting users, plus
job and error marker rows), then inserts a fresh one. `--reset`
only removes. The interests catalog (`Interest`) and the
`demo-tester` badge remain — they are shared and harmless. Tables
whose migrations have not been applied yet are skipped during cleanup
with a report; during insertion a missing table aborts the seed
(migrations first, then seed; rerunning after migrations
will clean up partial data).

Not seeded: friendships, stickers, file attachments, sessions,
passkeys, 2FA, moderation reports, time capsules, Ask Me.

## Admin monitoring

The **Monitoring** tab in `/admin` (visible only with the
`system.view` permission, i.e. for admins; the API enforces the same). One
`monitoring.overview` query, manual refresh or every 30 s.
Each section degrades independently — a dead Redis does not blank
the whole page. The response never contains env values, hostnames
or secrets.

| Section | Source |
|---|---|
| Services | DB `SELECT 1`, Redis PING (socket, AUTH from URL), S3 `HeadBucket`, SMTP: configuration completeness + TCP attempt, LiveKit: completeness + HTTP root GET. Statuses `ok` / `degraded` / `not-configured` + latency |
| API times | in-memory registry (window of the last 500 requests of this instance): count, errors, error rate, mean, p50/p95/p99, top procedures. Fed by tRPC middleware in `packages/api/src/index.ts`; resets on restart and does not sum replicas |
| Realtime | active SSE connections from the bus registry (`subscriberCount()`, this instance) + active sessions/users from the database |
| Storage | media references in the database (posts/messages/stories/avatars/banners) + S3 bucket listing limited to 5000 objects (truncation flag) |
| Job queue | counters by status, oldest overdue, next scheduled, 10 most recent failed with the error; **Retry** (one) and **Retry all failed** actions (limit 100) — reset status to `pending`, attempts to 0, write an audit log |
| Errors | ErrorLog: 24 h / 7 days, by source, most frequent messages, newest (messages truncated to 200 characters) |
| Migrations | reads `_prisma_migrations`: applied/unfinished/rolled back, last applied, list |
| Backups | listing of the `BACKUP_DIR` directory (`*.dump` files: size, date). Without env — a message, not guessing |
| Deployments | `DEPLOY_HISTORY_FILE` file in JSON lines format: `{"at":"…","version":"…","commit":"…","by":"…"}` per line; invalid lines skipped |
| Integrations | OAuth Google/GitHub/Apple, Web Push, GIF, translation, TURN — configuration completeness |
| Configuration diagnostics | for ~40 env variables only "set / not set", never the value |
| Version | `APP_VERSION` (fallback `0.2.0`), commit from `GIT_COMMIT`/`COMMIT_SHA`, Node, uptime, `NODE_ENV` |

New env (optional): `BACKUP_DIR`, `DEPLOY_HISTORY_FILE`,
`GIT_COMMIT` (or `COMMIT_SHA`). No migration and no new tables.

Limitations, plainly:

- API metrics and the SSE counter are per instance and in memory — with many
  replicas each shows its own data;
- the SMTP probe only proves the port responds (no EHLO and sign-in);
  the LiveKit probe checks the HTTP root, not media;
- deployment history exists only if the deployment process appends
  lines to `DEPLOY_HISTORY_FILE`;
- the S3 listing is truncated to 5000 objects.

## Verification done at implementation

- `node --check scripts/seed-demo.mjs`, `--dry-run` (counts above),
  safeguard refusals: missing `SEED_DEMO`, `NODE_ENV=production`, URL
  with `prod`, remote host without the flag — all exit 2 before connecting;
- plan determinism (same seed = identical JSON), uniqueness of
  emails/usernames/ids;
- monitoring helper tests (`packages/api/src/lib/monitoring.test.ts`),
  router import with `monitoring.*` procedures;
- `scripts/check-i18n.mjs` clean, `monitoring.*` keys × 6 dictionaries;
- web vitest and API tests (numbers in the task report).

Not verified on a live database (no generated Prisma client
and Postgres in the execution environment): the actual seed insert,
signing in with a demo account and probes against live services require
running at Błażej's after `db:generate` and migrations.
