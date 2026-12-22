# Admin panel (/admin) — Stage 6

A moderation and administration panel on real database data. Zero placeholders:
every counter, list, and action goes through tRPC (`admin.*`) to Postgres.

## Bootstrapping the first admin

1. Apply migration `20261215030000_admin` (`db:generate` + `migrate deploy`
   or `db:push`). Without it the panel returns errors, but the rest of the app works
   (suspensions and maintenance fail-open, see below).
2. Set `ADMIN_EMAILS` in the server env — a comma-separated list of emails,
   e.g. `ADMIN_EMAILS=owner@example.com,second@example.com`.
   Only a user with `emailVerified = true` for that address is treated as an **admin** in the
   `effectiveRole` helper (`packages/api/src/lib/admin.ts`) **without a database write** —
   removing the email from the env revokes the permissions. This is the bootstrap path.
3. Verify that mailbox (Settings → Account → resend verification), then sign in and open `/admin`. From there you can grant the
   `admin`/`moderator` role to other accounts (the `User.role` column); after granting the role
   in the database, the `ADMIN_EMAILS` entry can be removed.
4. Enable two-factor authentication (TOTP or passkey) in Settings → Account.
   Staff procedures require it server-side; until then `admin.me` reports
   `staffTwoFactorRequired: true` and the panel shows a banner instead of
   working controls. Enrolment is never gated, so the bootstrap admin
   cannot lock themselves out. Destructive staff actions additionally
   require a fresh step-up identity confirmation.

### Upgrading or operating without SMTP

Before upgrading, check `admin.me` and `account.status`. If the only
administrator relies on the environment list and their mailbox is unverified,
verify it before rollout. The public profile checkmark is not email proof.
An explicit stored `User.role` grant works without SMTP. On an isolated
development instance use a private Mailpit inbox to verify a test account.
On a self-hosted instance without mail, the database operator can instead
grant `admin` to a single independently authenticated owner ID using the
private database console. Verify the exact account ID with the operator,
review the affected row and confirm `admin.me.storedRole` before opening
registration. Do not mark an unverified mailbox as verified or rely on
a typed email alone. Remove stale addresses from `ADMIN_EMAILS`.

## Roles and permissions

`User.role`: `user | moderator | admin` (TEXT, zod validation in the API).
Permission map: `ROLE_PERMISSIONS` in `packages/api/src/lib/admin.ts`,
enforced in every procedure via `requirePermission`.

- **moderator**: dashboard, user list/details, warnings,
  suspensions, post and community moderation, report queue,
  appeals, error list.
- **admin**: everything, additionally role changes, account verification, badges,
  announcements, questions of the day, flags, maintenance mode, audit log,
  service status.
- **user**: no panel access; can file an appeal
  (`admin.createAppeal`, max 3 open) and see their own appeals.

Safeguards: you cannot suspend/warn/change the role of yourself;
a moderator will not touch an admin account. Every mutation writes an `AdminAuditLog`
(actor, action, target, JSON details).

## Features

- **Dashboard**: counters (users, posts, messages, open reports
  and appeals, conversations, active stories, upcoming events, suspended),
  DAU/WAU/MAU from activity (posts + messages + sessions), SVG charts of new
  users/posts over 14 days, weekly cohort retention (8 cohorts,
  activity = post/message/session in a given week), media storage
  (objects from the database + listing the S3 bucket if configured, cap 5000
  objects), service status (DB ping, is Redis configured?, job queue if the
  table exists, app version `APP_VERSION` or `0.2.0`, Node, uptime).
- **Users**: search, role and suspended filters, details
  (warnings, badges, recent posts, reports on posts), role change,
  suspension with a reason and a number of days, unsuspension, warning, account
  verification (`User.verified`, independent of `emailVerified`).
  **Show unresolved verification requests** lists signed-in users who used
  **Profile → Profile details → Request verification**, oldest first. Open
  **Details** to review the account; **Verify** requires confirmation and
  closes the request when the badge is granted. **Close** dismisses a request
  without granting anything. Only administrators with `users.verify` may
  access this queue. Requests use no uploaded documents or free text.
  There is one request per account; repeat submissions do not reopen it.
  Hard deletion removes the user's request.
- **Suspension enforced** in `protectedProcedure`
  (`packages/api/src/index.ts`): one cached lookup per user
  (TTL 30 s, per instance). A suspended user gets `FORBIDDEN` on everything
  except `admin.me`, `admin.createAppeal`, `admin.myAppeals` — so they can
  see the reason and file an appeal at `/admin`.
- **Posts**: list/search, reported filter, deletion, hiding
  (`PostModeration`).
- **Communities**: groups, channels, and spaces with counters, deletion.
- **Reports**: a queue from `Report` + status from `ReportReview`
  (no row = open). A dismiss/uphold decision with an optional action:
  delete/hide the post, warn/suspend the author.
- **Appeals**: `Appeal`; accepting an appeal against a suspension lifts
  the suspension by default.
- **Badges**: `Badge`/`UserBadge` CRUD + granting/revoking by user ID;
  `admin.userBadges` is a public read for the profile.
- **Announcements**: `Announcement` CRUD with a time window and a level
  (info/warning/critical); active ones are shown by `AnnouncementBanner` in `__root`
  (the `admin.listActiveAnnouncements` endpoint is public, the content is
  public by definition; dismissing the banner works per browser session).
- **Questions of the day**: `DailyQuestion` CRUD with a date schedule (UTC day,
  one date = one question). `admin.dailyQuestionToday` is the contract for the
  answering surface from the next stage.
- **Flags**: `FeatureFlag` CRUD, the `getFlag(db, key)` helper with a 10 s cache
  (`packages/api/src/lib/admin.ts`).
- **Maintenance mode**: the `maintenance` flag (+ an optional message).
  The `apps/server/src/maintenance.ts` middleware returns 503 except for `/health`,
  `/api/auth/*`, and the admin panel namespaces in tRPC (`admin.*` and
  `monitoring.*` — the monitoring tab; without this, `monitoring.overview`
  returned 503 throughout maintenance mode, even though the rest of the panel
  worked; `system.view` authorization still applies per procedure).
  Auth stays open deliberately:
  otherwise an admin with an expired session could not log in to turn
  maintenance off. Flag cache 10 s per instance.
- **Errors**: `ErrorLog` fed from tRPC `onError` (server errors only)
  and Fastify `setErrorHandler` (5xx, response shape preserved).
  A list with a source filter, stack on expansion, cleanup of entries older than
  30 days.
- **Audit**: an `AdminAuditLog` list with an action filter.

## Data model

`packages/db/prisma/schema/admin.prisma` + migration
`20261215030000_admin` (additive: the `role`, `verified`,
`suspendedUntil`, `suspensionReason` columns on `user` and 11 new tables).
`Report` and `Post` live in another stage's `schema.prisma`, so report status
and post hiding are held by the side tables `ReportReview` /
`PostModeration` keyed by target ID. Both use a cascading foreign key. Deleting the post
removes its report and review; the moderation audit records the action and
IDs, not the content or submitted note.

## Explicit content review

In the post menu, choose **Report post → Explicit sexual content**.
Do not copy the content into the notes. Reports reference the original
post. The reporter can also hide the post or block the account immediately.
From **Admin → Reports**, a moderator or administrator can dismiss a report,
hide or delete the post, warn its author or suspend the account. A report
alone never establishes a violation. Check the original and the context
before acting. A hidden post is not a storage purge: for prohibited media,
also remove the stored object and invalidate public CDN copies according to
your incident-handling policy. Never redistribute private files for review.

The built-in checks run locally. They reject a small set of explicit
destinations and high-confidence promotional phrases in visible text and
link fields, including direct messages and bot posts. The GIF picker
requests [Tenor's high filter](https://developers.google.com/tenor/guides/content-filtering)
or [GIPHY's G rating](https://developers.giphy.com/docs/) and excludes GIPHY
responses without an explicit G rating. These safeguards do not match
every language, euphemism, redirect or obfuscation. Existing projections
are filtered on read; permission-checked review routes retain access to
evidence. The checks do not log rejected content or send it to a third party.
Use the [upload controls](uploads.md#blocking-known-file-hashes) for known
files. There is no visual or audio classifier. For stronger protection,
quarantine new objects privately and require a trusted moderation verdict
before publication; restrict external media too. Neither a MIME type nor
a clean hash establishes that a file is safe.

## Limitations (honestly)

- 🟡 **Hidden posts are filtered everywhere (Beta 1).** `PostModeration`
  has an FK relation to the post, and the `post-visibility` helper adds
  `moderation: { is: null }` (and `deletedAt: null` for soft-delete) to
  feeds, search, profiles, RSS/JSON, embeds/share/OG, and extras.
  A hidden post is invisible to the author too; the admin panel sees it
  with a marker (the `hiddenOnly`/`trashedOnly` filters in the post list).
- 🟠 **Migration not applied to any database** and the Prisma client
  not regenerated in this environment (like the earlier stages). The router uses
  `any` casts on `ctx.db`, so types do not depend on generation; before
  deploy: `db:generate` + migration.
- Fail-open before the migration: the suspension lookup and the maintenance flag let
  traffic through on a DB error (otherwise a missing column/table would take the API down).
  After the migration, enforcement is hard, with cache delay up to 30 s
  (suspension) and 10 s (maintenance) per instance; actions from the same
  process invalidate the cache immediately.
- DAU/WAU/MAU and retention count activity from posts/messages/sessions
  loaded into memory (30/56-day windows). At large scale this needs to
  move to SQL aggregates.
- S3 bucket size: listing up to 5000 objects; on error the panel
  shows "unknown", not zero.
- Job queue: the panel detects the `job`/`jobQueue`/`backgroundJob` table
  defensively (try/catch); Stage 1 added a `Job` model with a status, so
  the probe shows the total count and a breakdown by status.
- The announcement banner is in `__root`; the shell (Stage 7) may move/
  restyle it. There is no link to `/admin` in the shell navigation — entry is
  via URL.
- The profile header labels an admin-verified account **Verified by incommon**.
  This is distinct from a verified website, confirmed email, business
  profile or collectible badge. It does not imply staff status, confer new
  permissions or classify a profile as real, a fan page or a parody. The
  label is not currently shown on individual posts.

## Tests

- `packages/api/src/lib/admin.test.ts` (node:test, 16 tests): permissions,
  `ADMIN_EMAILS`, suspensions, DAU/WAU/MAU, retention, flags/cache,
  maintenance routing, fail-open.
  Run: `cd packages/api && ../../apps/server/node_modules/.bin/tsx --test src/lib/admin.test.ts`
- Router guards and suspension enforcement were verified manually on a
  mock database via `appRouter.createCaller` (user rejected, env admin
  accepted, suspended blocked except for the appeal).
