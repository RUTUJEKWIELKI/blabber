# Account and security (Stage 5)

As of 2026-12-15. Migration `20261215060000_account` **is not applied
to any live database** — before deploy, `db:generate` + `migrate deploy`
(or `db:push`). Until then the `account` router reports
`migrationPending: true`, and enabling 2FA ends with an adapter error;
email/password login works as before.

## What is what

| Feature | Status | Notes |
|---|---|---|
| Email verification | ✅ code, 🔵 sending without SMTP | `sendOnSignUp`, banner + resend in settings |
| Password reset | ✅ code, 🔵 sending without SMTP | `/forgot-password`, `/reset-password?token=`, reset revokes other sessions |
| Verification required at login | deliberately disabled | existing accounts do not have verified email; enabling it = a product decision |
| OAuth Google/GitHub/Apple | 🔵 no keys | buttons only for configured providers (`account.providers`) |
| 2FA TOTP + recovery codes | ✅ better-auth plugin | QR, codes shown once, secret encrypted by the plugin, codes hashed |
| Passkeys | 🔵 no HTTPS | `@better-auth/passkey` installed (Beta 1): plugin + settings UI + login; RP from `BETTER_AUTH_URL`/`PASSKEY_RP_ID`, the ceremony requires HTTPS/localhost |
| Devices/sessions | ✅ | list without tokens, revoke of a single session |
| New login notifications | ✅ in-app, 🔵 email without SMTP | `LoginEvent`, new device detection (platform/browser + IP), alert in settings |
| Multi-account | ✅ | `multiSession` plugin (max 5), switching without a password; local account list without passwords |
| Deactivation | ✅ | profile hidden (profile + embeds), sign-out everywhere, login reactivates |
| Account deletion | ✅ | 30-day grace, cancellation, `account-delete` job + hourly worker sweep |
| Privacy center | ✅ | per-field field visibility, private account, who can message/call, read receipts, activity status |
| Data export | ✅ | Full JSON archive of user-owned domains + `mediaManifest` + completeness `manifest` (per-domain total/exported/cap/status, omitted secrets named); caps signalled, never silent; step-up + 5/hour rate limit + audit entry + email notice (`lib/data-export.ts`) |
| Step-up confirmation | ✅ | Sensitive actions (export, deactivate, deletion, bot token issuing, OAuth app registration/consent, destructive staff actions) need a fresh session (≤10 min) or a 5-minute grant from `account.stepUp` (password/TOTP/backup code); passkey/OAuth accounts confirm by signing in again (`lib/step-up.ts`) |
| Staff 2FA | ✅ | Moderator/admin procedures require TOTP or passkey server-side; `admin.me` stays readable with `staffTwoFactorRequired` so the first admin can enrol |
| Bot token revocation | ✅ | Password change/reset/set deletes personal + OAuth-delegated bot tokens and clears bot DM tokens (`packages/auth/src/bot-tokens.ts`) |
| Password policy | ✅ | min. 12 chars when set (existing shorter passwords still sign in); HIBP breached-password check, `HIBP_CHECK_ENABLED=false` disables |
| Auth rate limits | ✅ | ordinary auth ingress: 1,200 requests/minute per trusted client IP across GET/POST before parsing or beta reservations (Redis, with bounded per-instance fallback during outages); per-IP Better Auth rules + per-account sign-in backoff + reset/verification mail caps (`lib/auth-limits.ts`); no captcha yet (follow-up) |

## better-auth 1.7.30 — what is actually in the package

Checked in `node_modules`: the `two-factor` and `multi-session` plugins are in
core (`better-auth/plugins`), the social providers (google/github/apple) are in
core, email verification and password reset are core options. **Passkey is not in
core** — Beta 1 additionally installed the separate `@better-auth/passkey@1.7.30` package
(plugin in `packages/auth`, client in web, `passkey` table, UI in
settings and a button on `/login`); details and RP configuration:
`docs/beta1-notes.md`.

I did not write my own TOTP — the plugin does it in the standard way and better
(attempt rate-limit, `lockedUntil`, hashed backup codes).

## Configuration (env)

All optional, read from `process.env` in `apps/server/src/services.ts`
(like S3/TURN), also described in `.env.example` and `apps/server/.env.schema`:

- OAuth: `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`,
  `APPLE_CLIENT_ID/SECRET`. A provider is enabled only when both values are present.
  Callback: `<BETTER_AUTH_URL>/api/auth/callback/<provider>`.
  Apple: `APPLE_CLIENT_SECRET` is a generated client JWT (requires an
  Apple Developer account) — the code itself will not generate it.
- SMTP: `SMTP_HOST`, `SMTP_PORT` (587 by default), `SMTP_USER`, `SMTP_PASS`,
  `SMTP_FROM`, `SMTP_SECURE` (`true` = implicit TLS, forced on port
  465; otherwise STARTTLS when the server advertises it). Authentication
  requires TLS: credentials are never sent over plaintext. The SMTP client is
  our own and minimal (`packages/auth/src/mailer.ts`, no dependencies):
  AUTH LOGIN, plain text, dot-stuffing, 15 s timeout. Without
  `SMTP_HOST`+`SMTP_FROM` the mail **is not sent**. Only a generic diagnostic
  is logged, without recipient or message. Use Mailpit for local testing.
  We never report a send that did not happen.
- Email content is in English (the auth package has no i18n) — a known
  limitation.

## Data model

`packages/db/prisma/schema/account.prisma` + migration
`20261215060000_account`:

- `two_factor` + `user.twoFactorEnabled` — the shape required by the plugin.
- `account_state` — `deactivatedAt`, `fieldVisibility` (JSON).
- `account_deletion` — request, `deleteAfter` = +30 days, `cancelledAt`,
  `completedAt`.
- `login_event` — every session creation (the `databaseHooks.session.create` hook),
  `isNewDevice`, `seenAt`.

Side tables have a plain `userId` without FKs (the stage 3/6 convention), so after a
hard deletion of a user, orphaned rows may remain in other stages' side
tables; the main relations (posts, sessions, accounts, messages)
cascade-delete with the `user` row.

## Profile field visibility

Fields: `email`, `birthday`, `location`, `website`, `followers`; values
`everyone | followers | onlyMe`. The defaults preserve the existing
behavior (email only for yourself, the rest public; birthday is additionally
subject to the existing `showBirthday` opt-in). Enforcement:
`user.profile` (DTO), embeds/share (treated as a stranger — only
`everyone`). A hidden follower count is `null`, never a fake 0.

People discovery, direct profiles, and follow lists check both block directions,
suspensions, deactivation, and pending deletion. The owner retains their private
view; **View as someone else** uses stranger permissions. Private accounts can
still receive requests by handle, but non-followers cannot search their bios or
see their counts. Public post totals count only published top-level posts with
matching, explicitly public audience metadata, excluding removed, moderated,
and viewer-hidden posts. Muting suppresses discovery, not direct profile visits.
The settings lists retain minimal identities so users can undo blocks and mutes.

## Closed post visibility gap

The extras feeds (custom/discover/local via `postPage`, boards, shared
collections) and public embeds/share did not filter the Stage 3 friends-only
visibility. Now: `filterPostsByVisibility` in `postPage`,
boards, and shared collections (along with zeroing out quotes the viewer cannot
see), and embeds reject posts with visibility other than
`public`/none and posts by deactivated authors.

## Tests

`packages/api/src/lib/account.test.ts` — providers/SMTP from env, grace
period (30 days, states, due), field visibility (normalization, defaults,
followers, DTO), new device detection, media manifest.

The `account.providers.passkeys` flag reports whether this server registered the passkey endpoints. It does not attest to device support, RP setup, or enrollment. Account settings read the signed-in user’s current TOTP enrollment flag from the database, not an earlier session snapshot.
