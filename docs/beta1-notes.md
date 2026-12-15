# Beta 1+2 — implementation notes (2026-12-16)

Scope: backlogs from stages 1–8 in the auth/posts/worker/admin/
infrastructure area + GitHub Actions. None of this was tested on a live
database/HTTPS/Docker in the author's environment (no Docker, the Prisma
engine does not download — ECONNRESET); the evidence is unit tests with
mocks, the build, and static audits. Statuses in
`docs/IMPLEMENTATION_STATUS.md`.

## Passkeys 🔵

- `@better-auth/passkey@1.7.30` in `packages/auth` (plugin) and `apps/web`
  (client). UI: settings → add/remove a passkey, a passkey login button on
  `/login` (hidden when the browser/context does not support it).
- RP ID by default = the hostname from `BETTER_AUTH_URL`, name `incommon`
  (`PASSKEY_RP_NAME`), origins = the API origin + the `CORS_ORIGIN` origin.
  When the web app is on a different domain than the API (e.g. `example.com`
  vs `api.example.com`), set `PASSKEY_RP_ID=example.com` — the RP ID must be
  a suffix of the login page's origin.
- **Requires HTTPS** (or `localhost`). Without HTTPS, the ceremony cannot be
  verified — hence 🔵, not ✅.
- The `passkey` table in the `20261216100000_beta1_passkeys_soft_delete`
  migration.
- Along the way, the missing client plugins `twoFactorClient()` and
  `multiSessionClient()` in `auth-client.ts` were fixed (2FA/session actions
  in settings had no client-side counterparts).

## Post visibility: admin-hidden + soft-delete

One helper, `packages/api/src/lib/post-visibility.ts`:
`VISIBLE_POST_WHERE = { deletedAt: null, moderation: { is: null } }`.
`PostModeration` and `ReportReview` got real FK relations (CASCADE; the
migration deletes any orphans before adding the FKs), so filtering happens
in SQL, not via id lists.

Applied everywhere: feeds (home/following/trending/explore), profile,
search and autocomplete, replies/quotes (a quoted hidden post = `null`),
post and reply counters, notifications (post = `null`), RSS/JSON
Feed/sitemap, share/OG/oEmbed/embed, extras (discussions, boards,
collections, Wrapped, author statistics), scheduled publications. A
hidden/deleted post is invisible also to its author; exceptions: the admin
panel and the author's trash. Exporting one's own data includes such posts
with the `deletedAt` field (right to one's data); statistics and feeds do
not.

Soft-delete: `post.deletedAt`, deleting = moving to the trash (settings →
Trash: restore / delete forever), permanent deletion after 30 days by the
worker scheduler (`trash-purge`, hourly; media goes to S3 GC). Note:
purging a parent also deletes replies (FK cascade), like the former hard
deletion. The existing undo toast on the post card works unchanged.

## Scheduler: capsules and Stories countdown

- Time Capsule: the worker opens capsules after `opensAt` (a tick every
  15 s + a `capsule-open` job scheduled at creation), a `capsule_opened`
  notification + realtime + push. Lazy-open on read remains as a safety net;
  a shared atomic claim prevents duplicates.
- Stories countdown: "remind" subscriptions get a
  `story_countdown_ended` notification + realtime + push after `endsAt`
  (`story_interaction.notifiedAt` as the claim; a vanished item is marked
  silently).

## S3 GC

`countObjectReferences` checks 20 reference sources before deleting an
object: chat attachments, stickers, message media, posts (image/link/
content; posts in the trash deliberately hold references until purge),
avatar/banner, stories and highlights, boards, conversations and
wallpapers, events, projects, capsules, and JSON scans (galleries, featured
media, story items, profile links) in batches. An error checking a source =
the object stays. Only `uploads/` keys. `S3_GC_DRY_RUN=true` = log-only mode
("would delete"). Expired stories also report media to GC.

## Admin: query optimizations

- `openReports` counted in SQL via the `review` relation (no more fetching
  all ids), the report list with SQL pagination (no more silent 500 limit),
  the post list without loading all of `post_moderation` (relation +
  `hiddenOnly`/`trashedOnly` filters), 56 days of activity fetched once (30
  days computed in memory), storage statistics with a single user
  aggregation. The dashboard also shows the counts of hidden posts and posts
  in the trash.

## Docker: pins, Redis requirepass, silo instead of MinIO

- All images pinned to exact versions (overridable via `*_IMAGE`):
  `postgres:16.9`, `redis:7.4.5`, `coturn/coturn:4.19.2-r0`,
  `livekit/livekit-server:v1.13.11`,
  `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`.
- **MinIO community disappeared from Docker Hub in September 2026** (the
  `minio/minio` and `minio/mc` images removed, the repo archived) — pinning
  old tags will not work. Silo is a maintained fork: the same S3 API,
  `MINIO_*` variables, data format, and `mcli` client. The service is still
  called `minio`, so `S3_ENDPOINT` and the rest of the configuration are
  unchanged.
- Redis always with `--requirepass $REDIS_PASSWORD` (a default dev
  password; the same password goes into the server's `REDIS_URL` and the
  LiveKit configuration).

## Migrations

- The new baseline migration `20261213000000_baseline_initial` — without it,
  `migrate deploy` on an empty database failed (the initial tables were not
  created by any migration). Details: `docs/migrations-audit.md`.
- `scripts/audit-migrations.mjs` — a static schema-vs-migrations audit
  (118/118 tables, no missing columns/indexes/FKs), in CI.
- `scripts/verify-migrations.sh` fixed: the correct user (`blabber`), a
  one-off `*_verify` database, `migrate deploy` instead of a destructive
  reset, a database-name guard, a timeout with an error code.
- To apply on the live database: the baseline (a no-op or
  `migrate resolve --applied`) + `20261216100000_beta1_passkeys_soft_delete`
  and earlier unapplied stage/beta migrations.

## CI (.github/workflows/ci.yml)

Jobs: `static` (turbo typecheck, i18n audit, migration audit), `unit`
(vitest web with coverage as an artifact + API `node:test` tests), `build`,
`migrations` (Postgres+Redis services, `migrate deploy` from an empty
database), `e2e` (a Postgres service + Redis requirepass and Silo via
`docker run`, migrations, build, server+preview, Playwright
chromium/firefox/webkit/mobile, artifacts on failure). pnpm and Playwright
browser caches, concurrency cancel-in-progress, per-job timeouts, only test
secrets in env. New scripts: root
`test:web`/`test:api`/`test:e2e`/`audit:migrations`, `@blabber/api` `test`.
`@playwright/test` is now a root devDependency, `@vitest/coverage-v8` a web
devDependency, `tsx` an api devDependency.

CI was not run on GitHub in this environment — the first run will verify,
among other things, downloading the Prisma engine, the silo/redis images,
and e2e scenarios on a live stack.
