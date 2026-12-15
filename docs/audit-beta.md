# Beta audit (Stage Beta 3, 2026-12-16)

Scope: dead code/buttons/links, unfinished forms, missing endpoints or
translations, loading states, redirects, protected/admin permissions,
API-without-UI and UI-without-backend, dead dependencies. Areas owned
by parallel workers (passkeys, admin-hidden, soft-delete, daily/
premiere features) were not touched. Performance work is in
`docs/performance.md`.

Method: grep sweeps (TODO/FIXME/placeholder/mock, `href="#"`, empty
`onClick`, hardcoded `aria-label`/`title`/toast strings), procedure
inventory vs web usage, dependency usage scan, manual review of the
auth guard, redirect handling and admin permission checks,
`scripts/check-i18n.mjs`.

## Fixed

1. **Dead template endpoint removed** — `privateData` in
   `packages/api/src/routers/index.ts` was leftover scaffolding
   returning the session user; no client used it. `healthCheck`
   stays (monitoring).
2. **Deep links lost after login** — the `_auth` guard stored any
   pathname in `returnTo`, but `getAuthDestination` only honored
   `/home|/profile|/search|/settings`, so e.g. `/messages/<id>`
   landed on `/home`. It now honors any same-origin absolute path
   and rejects protocol-relative/backslash/scheme/whitespace values
   and the auth pages themselves (open-redirect safe). Covered by
   `apps/web/src/lib/auth-destination.test.ts`.
3. **404 page full-page reload** — the root not-found page used a
   plain `<a href="/explore">` from before that route existed; now a
   router `<Link>`.
4. **Hardcoded English toast label** — the query-error toast action
   said `"retry"` in every language; now `common.tryAgain` via the
   dictionary.
5. **Unused web dependencies removed** — `@polar-sh/better-auth` and
   `@stylexjs/stylex` had zero imports in `apps/web`. (Lockfile must
   be regenerated with the next `pnpm install`; see Limitations.)
6. **Missing lazy loading on images** — avatars and the friends-page
   post image now use `loading="lazy" decoding="async"` (post media,
   link previews and chat media already did).

## Checked, no problem found

- No TODO/FIXME/XXX/HACK, `href="#"`, empty click handlers or
  "coming soon" placeholders in app code (matches were test mocks and
  legitimate `placeholder` props/keys).
- `check-i18n`: clean — 0 hardcoded UI strings outside the allowlist;
  all six dictionaries have identical keys/params (test-enforced).
- Forms: every `<form>` has a submit handler; buttons without
  `onClick` are submit buttons, menu triggers or multiline-handler
  false positives.
- Loading states: router `defaultPendingComponent`, `_auth`
  `pendingComponent`, feed/notification/message skeletons exist.
- Permissions: only two `publicProcedure`s (`healthCheck`,
  `admin.listActiveAnnouncements`, plus `account.providers`);
  everything else is `protectedProcedure` (session + suspension
  check). Admin procedures check per-permission grants server-side
  (41 permission references in `routers/admin.ts`); the admin UI only
  hides tabs, it is not the enforcement point.
- Redirects: no open-redirect vector found after fix 2; sign-in/up
  navigate through `getAuthDestination` only.
- Cursor pagination already present where lists are unbounded:
  post feed, notifications, chat messages, extras lists.

## API without UI (kept, documented — not deleted)

These procedures have no web caller today. They are kept because
deleting API surface is a product decision, and several are plausible
mobile/future-client surface: `account.reactivate`,
`admin.userBadges`, `admin.dailyQuestionToday`, `etap1.updateStickerPack`,
`etap1.pushUnsubscribe`, `extras.listStories`/`createStory`
(superseded by `social.listStories2`/`createStory2`),
`live.turnCredentials`, `live.leaveSession`, `safety.setPrivate`,
`social.postMeta`, `social.threadPosts`, `social.deleteHighlight`,
`unique.capsuleDetail`, `unique.askModeration`, `unique.moderateAsk`.
Recommendation: confirm with the product owner, then delete the
superseded story pair first.

## Open / not fixed here

- `chat.listConversations` / `listRequests` return the full list
  (now batched to 3 queries, see performance doc). A cursor cap
  would change UI behavior (folders/pinned sorting is client-side);
  needs a product decision before truncating.
- Several `findMany` calls rely on being bounded by user or an
  `in:` list (exports, candidate sets). Correct today; revisit if
  per-user data grows (e.g. data export loads all follows/
  notifications for the user — intentional for an export).
- CSS bundle is 482 kB (astryx theme + Tailwind). Not trimmed here:
  removing theme CSS risks unstyled components; measure with
  Lighthouse first.
- `mode-toggle` chunk is 125 kB (dropdown menu primitives) and is
  pulled by the shell/landing/auth shells. Splitting the theme menu
  out is possible but touches shared UI; left as a follow-up.

## Limitations

- No live database or browser session was available: permission and
  redirect behavior was verified by code review and unit tests, not
  end-to-end. E2E (Playwright) was not run.
- Lockfile: dependency removal in `apps/web/package.json` needs
  `pnpm install --lockfile-only` before a frozen install; not run
  here because parallel workers were editing `pnpm-lock.yaml`.
