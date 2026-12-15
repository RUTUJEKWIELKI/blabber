# Closed beta: mechanics and criteria

Status as of 2026-12-16 (Beta Stage 7). This document **does not declare
readiness** to launch the beta — it is a checklist of criteria to tick off
on a live environment and a description of the mechanics. Many items depend on
earlier stages (migrations, Docker, SMTP, S3, LiveKit), whose
state is described in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Mechanics (implemented in code)

- **Invite-only mode:** `BETA_INVITE_ONLY=true` on the server. Email
  registration requires a valid code (`betaInviteCode` in the form / link
  `/register?invite=BETA-XXXXX-XXXXX`); enforcement in the Better Auth user
  creation hook, so a first OAuth sign-in (new account)
  is also blocked, while existing accounts sign in normally.
- **Codes:** admin panel → Beta. Use limit, expiry date, label,
  revocation. Consumption is atomic (conditional update), one
  use per account, **Beta Tester** badge (`beta-tester`)
  awarded automatically.
- **Waitlist:** form on the landing page (visible in invite-only mode).
  The admin invites from the list — a one-time code for
  14 days is created; the email only goes out with SMTP configured, and the panel says
  plainly whether sending succeeded.
- **Feedback:** button in the app → `feedback` table → admin panel
  → Beta (triage open/reviewed/closed).
- **Changelog / help:** public `/changelog` (data in
  `apps/web/src/lib/beta7.ts`, i18n content ×6) and `/help` (FAQ i18n ×6).
- **Guide:** tour after signing in, skippable, state per account
  (`beta_tour_state`) + localStorage fallback, restart from `/help`.
- **Status:** `/status` (after signing in) + `GET /health` with services
  database/redis/storage/jobs (`ok`/`error`/`not_configured`).
- **PWA:** update prompt — the new service worker waits for the user's
  consent instead of swapping assets mid-session.
- **Client errors:** `window.onerror` + unhandledrejection →
  `beta.reportClientError` → `ErrorLog` (`source: "client"`), with
  deduplication, a rate limit and scrubbing secrets from URLs.
- **Backups:** `scripts/backup.sh` / `scripts/restore.sh`,
  procedures in [deployment.md](deployment.md).

Migration: `20261216070000_beta_launch` (additive, **not applied**
to any live database as part of this stage; before enabling invite-only
mode, `db:generate` + migration are required).

## Closed beta criteria (checklist)

### Infrastructure and data
- [ ] A live environment comes up from docker-compose (postgres, redis, minio,
      coturn, livekit) and passes the smoke test from deployment.md.
- [ ] All migrations applied, including `20261216070000_beta_launch`;
      `db:generate` done, types agree.
- [ ] Backup made and **restore tested** on a scratch database
      (date + result recorded); the backup schedule works off-host.
- [ ] `/health` monitored externally, the 503/degraded alarm works.
- [ ] TLS on web/api, correct `BETTER_AUTH_URL`/`CORS_ORIGIN`.

### Accounts and invitations
- [ ] `BETA_INVITE_ONLY=true` tested live: registration without a code
      rejected, with a code works, a one-time code does not work a second time,
      OAuth for a new account blocked, an existing account signs in.
- [ ] SMTP works: verification/reset emails and waitlist invitations
      arrive (not in spam) with the correct sender domain.
- [ ] First admin via `ADMIN_EMAILS`, Beta panel available only to
      admins (a moderator does not see the tab).
- [ ] Decision: beta seat limit and the pace of inviting from the list.

### Product
- [ ] Feedback from the app reaches the panel and someone reviews it
      (owner + triage rhythm).
- [ ] Tour, changelog and help checked in the browser (Polish + English at minimum),
      landing page with the waitlist form works on mobile.
- [ ] The status page shows the real state of services; deliberately turning off
      redis/S3 gives `error`, missing configuration gives `not_configured`.
- [ ] PWA: deploying a new version shows the update prompt, reload
      does not lose a post draft.
- [ ] Client errors visible in admin → Errors after a deliberate test error.

### Security and law
- [ ] Rate limits (waitlist, feedback, client errors) — a conscious
      decision that in-memory per instance is enough at beta scale.
- [ ] Privacy: beta users know that DMs do not have E2EE yet
      (help Q4 says this plainly); privacy policy and terms
      published before invitations beyond the circle of friends.
- [ ] Account export and deletion work on a live database (Stage 5).
- [ ] Production secrets outside the repo, rotation after people with access.

### Operations
- [ ] Rollback plan rehearsed or at least read by
      the person on duty (deployment.md).
- [ ] Communication channel with testers (where to report outages besides feedback).
- [ ] Beta end criteria set in advance (number of users,
      stability, feature list) — the owner's decision, not this document's.

## Known limitations of the mechanics

- Race for the last use of a code: validation at registration and consumption after
  account creation are two steps. With simultaneous registration for the
  last use, the account will be created, but without the badge (server log
  `[beta] invite no longer redeemable`). One-time codes from the
  waitlist are not shared, so this mainly concerns multi-use
  codes at the limit boundary.
- Registration approvals and rate limits are in instance memory;
  with multiple server instances, registration must hit the same
  instance within a single request (satisfied — one HTTP request),
  and rate limits count per instance.
- The invitation email is sent synchronously in the admin mutation;
  no retry queue — on an SMTP error the code stays in the panel.
- `/health` storage only checks endpoint reachability (HEAD without
  credentials), not key correctness or bucket writability.
- Feedback requires signing in; signed-out users only have the waitlist.
