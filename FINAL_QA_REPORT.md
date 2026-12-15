# Final QA report — incommon stabilization (2026-12-14)

Scope: fixes for audit findings A08–A29 (A01–A07 and A13 fixed earlier),
the design system, and new defects C01–C15 found during stabilization.
Base: master `7720889`, locally HEAD `dec23ca`; 107 changed files
in the working tree, **without a commit and without a push**.

Report principle: facts separated from assessments; nothing is marked as
verified in the browser, because there was no live render of the logged-in application
in the implementation environment. Statuses: PARTIALLY VERIFIED /
UNIT VERIFIED (unit/integration logic tests + build), never
“browser verified”.

## Verdict in brief

- All audit findings A01–A29 have a fix implementation; A08–A29
  and C01–C15 from this stabilization are PARTIALLY VERIFIED / UNIT VERIFIED.
- Final tests: web vitest **388/388** (39 files, baseline 336),
  API **236/236** (baseline 221), vite build OK, check-i18n clean.
- E2E **not run** (204 tests / 12 files per the Playwright list) —
  reasons and run commands below.
- Readiness: conditional beta (after live verification by the owner),
  public release — no. Details and conditions in the “Readiness” section.
- E2EE still missing (only the plan `docs/e2ee-plan.md`); the product must not
  be described as E2EE.

## 28 review points (substantive summary)

1. **Page transitions (A08)** — a skeleton after 120 ms instead of old
   content under a new URL; the page title updated immediately; end of
   full-screen “checking session”.
2. **Information architecture (A09)** — Explore groups sections into Community /
   Create & collect / Every day with descriptions and one entry point; the More menu
   in the shell still flat (limitation).
3. **Lists first (A10)** — Bookmarks, Events, Spaces, Boards, Feeds,
   Projects, Time Capsule and Notifications show content before the form;
   creation as a disclosure.
4. **Picker instead of ID (A11)** — adding to collections (and Boards) via a post
   picker; the manual Post ID is gone from the UI.
5. **Settings (A12)** — tab in the URL (`?section=`), sticky sub-navigation,
   panels stay mounted (no state loss when switching).
6. **Composer (A14)** — auto-height, x/limit character counter, icon labels,
   Options closed with Escape with focus return.
7. **Composer fullscreen (A15)** — a 720 px content column and a clear X button.
8. **Post menu (A16)** — actions grouped, separators, edge collision
   handling (flip/shift).
9. **Right rail (A17)** — a real search input with suggestions, one
   trends threshold ≥2, rail hidden in task views (Messages, Settings).
10. **Messages (A18)** — a wider master–detail, actions in the “…” menu reachable
    by keyboard/touch, collapsible filters.
11. **Mini-chat and Feedback (A19)** — mini window actions on hover/focus; Feedback
    moves away, does not overlap the mini window.
12. **Explore (A20)** — posts first, empty sections hidden, end of trending
    duplication on wide screens (xl).
13. **Search (A21)** — one tab system, end of “Search 2.0”, a `scroll-mt` offset
    under the sticky header.
14. **Notifications (A22)** — list first, settings after the list, one
    empty state.
15. **Feed (A23)** — views min. 1, compact counters, a quote card, an end-of-feed
    message, a hint for empty Following, optimistic update
    with rollback, a fast-click guard.
16. **Command palette (A24)** — a full index of 26 sections + Stories + Groups,
    deduplication, grouping, an empty state.
17. **Keyboard shortcuts (A25)** — one registry; `g+m` only Messages,
    Media `g+i`; a guard for inputs and IME; conflict validation.
18. **Microcopy and i18n (A26)** — end of “2.0/3.0/server mail” jargon
    in 6 languages, formatting utilities, a pluralization matrix, relative time
    boundaries, device names instead of raw UA/IP.
19. **Accessibility (A27)** — focus halo, disabled contrast, reduced motion,
    post time as a link, Journal labels. Without a screen reader and zoom test.
20. **Studio (A28)** — the chart has axes, a range and an empty state instead of an empty
    grid without context.
21. **Visual details and privacy (A29)** — “Show on map” opt-in
    (off by default), empty cards hidden, one avatar component, canonical
    hex.
22. **Earlier phases (A01–A07, A13)** — profile privacy, message thread,
    search, drafts, profile prefill, messages, navigation
    and settings fixed earlier; regressions covered by the final suites
    388/236.
23. **Design system** — tokens (statuses, elevated, text-muted, border-strong,
    scrim), text-secondary contrast `#5F6B7A` ≥ 4.87:1, typography/
    spacing/radius/icon/motion/breakpoint scales, new Select/Switch/
    Radio/Badge/Avatar/Tabs/Alert/IconButton primitives (not adopted by pages),
    unification of existing ones, `docs/design-system.md` rewritten.
24. **Global responsiveness** — `overflow-x: clip`, `dvh`, safe-area, 16 px input
    on mobile. Implemented in code, **unverified on viewports**
    or devices.
25. **Backend privacy (C01–C03)** — end of scheduled posts leaking
    via notifications (notifications on publication, idempotent), a gate
    on the followers/following lists of a private account, `newSince` does not count
    private authors.
26. **Backend reliability (C04–C11)** — idempotent toggles instead of 500
    from P2002/P2025, transactions (edit/pin/block/follow-accept), unmasked
    `createCollection` errors, a `viewCount` deduper on polling, a correct
    `nextCursor`, stable pagination with tiebreakers, the `authorStats` time zone,
    real `likers.isFollowing` and `safety.state`.
27. **Client and realtime (C12–C15)** — no 4xx retry in React Query, localized
    toasts instead of raw English ones, correct `reconcileMessages` order,
    auth handler without stale `content-length`/`host`,
    SSE closed after the last listener (grace 5 s). 5 s polling still runs
    despite SSE.
28. **Verification and its limits** — web 388/388, API 236/236, build OK,
    i18n clean; E2E, live render, viewports, Firefox/WebKit, Lighthouse and CI
    unverified (environment and billing blockers). The bundle grew by 39 797 B
    (JS gzip +9 697 B) — the delta contains all UI changes.

## Master table A01–A29

Priorities and locations per `AUDIT.md`. “Test evidence” = evidence from the final
tests of this stabilization; no item was verified with a live
render in the browser.

| ID | Priority | Location | Problem | Root cause | Fix | Test evidence | Status |
|---|---|---|---|---|---|---|---|
| A01 | P0 | /profile (View as) | Preview showed the email despite “Only me”, Edit and private tabs | Preview was local state; the page rendered the owner DTO; profileMeta returned a hidden guestbook/token, followers without a visibility gate | Server-side previewAsOther (downgrade-only), applyProfilePrivacy as an API gate, preview without owner controls, skeleton without flash | API user-profile-privacy + account; regression in API 236/236 | PARTIALLY VERIFIED |
| A02 | P1 | /messages/[id] | Thread did not open, panel on “Select a conversation” | messages.tsx was the thread route layout without an `<Outlet/>` | Rename to messages.index.tsx, two-pane desktop, error+retry, skeleton, drafts per conversation | messages-routing on the real route tree; regression in web 388/388 | PARTIALLY VERIFIED |
| A03 | P1 | /search | “No posts found” for a phrase present in the feed and hashtag | Only content contains: no diacritics, author/link unsearchable, #tag caught prefixes, no visibility filters and debounce | lib/search.ts: Polish folding, AND tokens, phrases, whole #tag, from:@user, author+link+alt, privacy filters in the DB, debounce | search.test.ts 9 + search-query 6; regression 388/236 | PARTIALLY VERIFIED |
| A04 | P1 | /drafts | Duplicate drafts, ISO timestamp as content, false dates | Text and timestamp under separate keys; listing scanned a prefix; autosave on mount bumped updatedAt | One JSON record per account+context, upsert by a stable key, no empty drafts, legacy adopted without deletion | drafts.test.ts 10; regression web 388/388 | PARTIALLY VERIFIED |
| A05 | P1 | /settings | Username empty, placeholders posed as values | defaultValues from the session without refreshing; empty additional session fields | Source of truth trpc.user.profile, prefill once and never on dirty, block until loaded, aria validation, Cancel | profile-form.test.ts; regression web 388/388 | PARTIALLY VERIFIED |
| A06 | P1 | /live | Message with environment variable names | The dictionary text contained env names and an operator path; forms without configuration | A localized unavailable state with retry and a move to messages; diagnostics only server/admin | check-i18n clean, build OK | PARTIALLY VERIFIED |
| A07 | P1 | global navigation | Active item wrong on 7 routes, missing on /personalize | Every route manually passed activePage, many incorrectly | Central lib/navigation.ts, activity from pathname, aria-current, expanded More, mobile More sheet | navigation.test.ts (all routes); regression web 388/388 | PARTIALLY VERIFIED |
| A08 | P2 | globally, /live | Old content under a new URL, full-screen “Checking your session” | No transition progress signal; a session screen regardless of state | Transition skeleton after 120 ms, title immediately, end of full-screen checking session | web vitest 388/388, build OK | PARTIALLY VERIFIED / UNIT VERIFIED |
| A09 | P2 | information architecture | Dozens of sections, duplicate entry points, features undiscoverable | No grouping and descriptions; many entry points to the same thing | Explore: Community/Create & collect/Every day groups with descriptions, one entry point; More in the shell still flat (limitation) | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| A10 | P2 | Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications | Creation form before the content list | The page template started with a form | List first, creation as a disclosure | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A11 | P2 | /bookmarks, Boards | Adding to a collection required a manual Post ID | No picker; the UI exposed an internal identifier | Post picker instead of Post ID (also Boards) | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A12 | P2 | /settings | One giant page, sticky covered content | No tabs in the URL and no sticky offset | `?section=` tab, sticky sub-navigation, panels mounted | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A13 | P2 | /settings, personalization | Contradictory toggle, theme and accent states | Defaults before loading, personalization suppression blocked saved values, mirrors without account scope | No toggles before loading, dependent ones disabled, rollback, a suppression note, auto-theme timer, one accent path, syncAccountScope | quiet/preferences/passkey-state; regression web 388/388 | PARTIALLY VERIFIED |
| A14 | P2 | composer | Empty surface, icons without labels, no counter, Escape did not close Options | No auto-height, labels and Escape/focus handling | Auto-height, x/limit counter, labels, Options Escape + focus return | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A15 | P2 | composer fullscreen | Text stuck to the top, no max-width and no clear X | No content column in fullscreen | 720 px column + X | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A16 | P2 | post “…” menu | Items overlapped the composer/post, no grouping | No collision handling and action grouping | Grouping, separators, flip/shift collisions | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A17 | P2 | right rail | Search posed as an input, inconsistent Trending, rail in task views | An element that was not an input; different trends thresholds; no rail hiding | A real search input with suggestions, a shared trends threshold ≥2, rail hidden in messages/settings | web vitest 388/388, API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A18 | P2 | /messages | No master–detail, hover-only actions, filters dominated | Layout and actions designed for a mouse | Wider master–detail, actions in the “…” menu, collapsible filters | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A19 | P2 | chat mini window | Actions always visible, Feedback overlapped the mini window | No coordination of floating elements | Hover/focus actions, Feedback moves away from the mini window | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A20 | P2 | /explore | Empty sections, Trending duplication, tiles without priority | Sections rendered regardless of data; trending in two places | Posts first, empty sections hidden, end of trending duplication on xl | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A21 | P2 | /search | Two tab systems, “Search 2.0”, header under sticky | Parallel tab implementations; no scroll-mt | One tab system, end of Search 2.0, scroll-mt | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| A22 | P2 | /notifications | Settings before the list, two empty messages | Section order reversed relative to the user's task | List first (also A10), one empty state | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A23 | P3 | feed | Views 0 on a liked post, quote without a card, no end of feed, Following = For you | A counter without a minimum, no end/empty states, optimistic without rollback | Views min. 1, compact counters, quote card, end of feed, Following hint, optimistic rollback, fast-click guard | web vitest 388/388, API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A24 | P3 | Ctrl+K palette | Actions duplicates, truncated list, no Stories/Groups | An incomplete, non-deduplicated command index | Full index of 26 sections + Stories + Groups, deduplication, grouping, empty state | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A25 | P3 | shortcuts | g+m = Messages and Media at once | Scattered assignments, without conflict validation and guards | Shortcut registry, g+m only Messages, Media g+i, input/IME guard, conflict validation | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A26 | P3 | microcopy/i18n | “Search 2.0”, “server mail”, raw UA/IP, formatting errors | Version jargon in dictionaries, no formatting and pluralization utilities, raw technical data in the UI | End of 2.0/3.0/server mail jargon in 6 languages, formatting utilities, pluralization matrix, relative time boundaries, device names instead of UA/IP | check-i18n clean, web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A27 | P3 | accessibility | Weak focus, nested links, wrong labels, pale disabled | No focus/disabled tokens and motion rules | Focus halo, disabled contrast, reduced motion, post time link, Journal labels | web vitest 388/388; without a screen reader/zoom | PARTIALLY VERIFIED / UNIT VERIFIED |
| A28 | P3 | /studio | Empty chart without axes and range context | A chart without axes/range/empty state | Axes, range, empty state | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A29 | P3 | profile, personalization | White bars, inconsistent avatar, mixed hex, “Show on map” on by default | No single avatar component and tokens; opt-out instead of opt-in | Show on map opt-in off, empty cards hidden, one avatar, canonical hex | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |

## Master table C01–C15 (new defects found during stabilization)

C priorities assigned in this stabilization (C01/C02 = P1 because of
privacy; the rest P2/P3 by impact). Statuses as above: without verification
in the browser; backend defects covered by API tests.

| ID | Priority | Location | Problem | Root cause | Fix | Test evidence | Status |
|---|---|---|---|---|---|---|---|
| C01 | P1 | notifications / scheduled posts | A scheduled post leaked via notifications before publication | Notifications sent on creation, not on publication | Notifications on publication, idempotent | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C02 | P1 | followers/following of a private account | Follower lists of a private account readable by strangers | No privacy gate on the lists | A visibility gate on followers/following | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C03 | P2 | newSince | The new-content counter counted private authors | No privacy filter in the aggregation | A private-author filter in newSince | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C04 | P2 | toggles (like/follow etc.) | A race ended in 500 (P2002/P2025) | Non-idempotent operations on concurrent requests | Idempotent toggles | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C05 | P2 | post edit, pin, block, follow-accept | Partial writes on errors midway through an operation | No transactions around multi-step operations | Transactions: edit/pin/block/follow-accept | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C06 | P3 | createCollection | Errors masked as success/an unclear result | Catching and hiding collection creation errors | Errors propagated to the client | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C07 | P2 | channel viewCount | The counter grew on polling every 5 s without new views | Every fetch counted as a view | A view deduper with TTL | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C08 | P2 | feed / pagination | nextCursor null on an empty filtered page truncated the feed | The cursor computed after filtering the page | A correct nextCursor despite an empty filtered page | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C09 | P2 | pagination: chat, likers, followers, editHistory, replies | Unstable page order (duplicates/omissions) | Sorting without a tiebreaker on equal keys | Tiebreakers in all lists; replies cap 500 | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C10 | P3 | authorStats | Author statistics computed in the wrong time zone | Aggregation without the user's time zone | The correct time zone in authorStats | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C11 | P3 | likers, safety | likers.isFollowing and safety.state always false | Hardcoded false values instead of the real state | The real isFollowing and safety.state state | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C12 | P2 | client / React Query, toasts | Retrying 4xx errors; raw English toasts | Default retry regardless of status; server messages straight into the UI | No retry on 4xx; localized toasts | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| C13 | P2 | reconcileMessages | Wrong message order after reconciliation | Sorting/merging without a stable order | The correct order in reconcileMessages | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C14 | P2 | auth handler | Stale content-length/host broke auth requests | Headers passed without refreshing after modification | Auth handler without stale content-length/host | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C15 | P2 | SSE / EventSource | The connection never closed after the last listener | No EventSource closing in the coordinator | Grace close 5 s after the last listener (coordinator integration) | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |

## Design system (outside the A/C tables)

- Tokens: statuses, elevated, text-muted, border-strong, scrim; text-secondary
  contrast `#5F6B7A` ≥ 4.87:1.
- Scales: typography, spacing, radii, icons, motion, breakpoints.
- New primitives: Select, Switch, Radio, Badge, Avatar, Tabs, Alert,
  IconButton — **not yet adopted by pages**; adoption is a separate step
  after live verification.
- Unification of existing components; global responsiveness:
  `overflow-x: clip`, `dvh`, safe-area, 16 px input on mobile.
- `docs/design-system.md` rewritten.
- Bundle: baseline dist 4 080 872 B / 122 assets / JS gzip 957 614 B →
  after stabilization 4 120 669 B / 124 assets / JS gzip 967 311 B
  (delta +39 797 B; JS gzip +9 697 B; contains all UI changes).

## Scores (1–10, without inflation)

The scores are based on code and tests, not on a live render; therefore
none exceeds 7, and responsiveness and the mobile version were deliberately not
scored numerically.

| Area | Score | Brief justification |
|---|---|---|
| Appearance | 7/10 | Tokens, scales and unification implemented; primitives not adopted, no render-to-reference comparison |
| UX | 6/10 | Lists first, picker, settings in the URL, palette and shortcuts fixed; More still flat, no live test |
| Reliability | 6/10 | C01–C15 closed by tests; polling despite SSE, no E2E and CI |
| Code consistency | 6/10 | Registries (navigation, shortcuts), formatting utilities; dead sinceId, unnecessary server dependencies |
| Responsiveness | unverified | Global rules implemented, no viewport tested |
| Mobile version | unverified | 16 px input and safe-area in code; no device/viewport test |
| Accessibility | 5/10 | Focus, contrast, reduced motion, labels; no screen reader, 200% zoom and live WCAG audit |
| Performance | 5/10 | Bundle +39 797 B; Lighthouse/Web Vitals unmeasured; 5 s polling despite SSE |
| Localization | 7/10 | 6 languages, check-i18n clean, pluralization and formatting; search dates only in extra results |
| Stability | 6/10 | 388/388 + 236/236, build OK; no E2E, CI and live-database migration verification |
| Beta readiness | 5/10 | Conditional — see below |
| Public readiness | 4/10 | No — see below |

## Readiness

### Beta — conditional (5/10)

A beta for a limited group of testers only after meeting the conditions:

1. Commit/push of the stabilization package with the owner's consent and a pull without startup
   errors (a fresh launch per the instructions, without a series of blockers).
2. The owner's manual click checklist (below) passed in a logged-in
   session, including share on the first/last post, dark, fullscreen,
   **bold**, ||spoiler|| and the A01–A29 and C01–C15 paths.
3. E2E run on an environment with Docker (commands below) and passing.
4. GitHub Actions CI unblocked (billing) and green.
5. S3 upload tested on a real bucket (env + CORS,
   `docs/uploads.md`) or the feature disabled for testers.
6. A message to testers without an E2EE declaration.

### Public release — no (4/10)

Beyond the beta conditions, at least the following are missing: full verification
(`verify:all` with Docker), backup+restore tested in practice,
staging HTTPS, a Lighthouse measurement, viewport/browser tests
(Firefox/WebKit), adoption of the design system primitives or a deliberate decision
to defer them, and a decision on E2EE (a separate security project;
without it, end-to-end encryption must not be declared).

## Open / limitations

- Polling every 5 s still runs despite SSE (remove after live SSE verification).
- Unnecessary server dependencies `@hono/trpc-server` and `zod` (removal requires
  pnpm and the lockfile).
- Autocomplete on a limited candidate window of 300/500.
- `enqueueJob`: dedupe after `done`/`failed` is a no-op.
- The dead `sinceId` parameter.
- Orphaned plain-id records — a proposal for a reporting job.
- New design system primitives not adopted by pages.
- The More menu in the shell flat (A09 partially).
- Search: dates only in extra results.
- Trending: threshold ≥2 (with low activity the section may be empty).
- No live render, viewport and browser tests.
- CI blocked by account billing.
- No E2EE; env-dependent features (including S3) unverified live.

## Verification commands

Tests and build (from the repository directory):

```bash
pnpm test:web        # web vitest — expected 388/388 (39 files)
pnpm test:api        # API — expected 236/236
pnpm --filter web build   # vite build — expected OK
node scripts/check-i18n.mjs   # expected: clean
```

E2E (not run in this stabilization; requires Docker and browsers):

```bash
pnpm exec playwright install chromium firefox webkit
docker compose -f docker-compose.test.yml --profile app up -d --build
E2E_BASE_URL=http://localhost:3301 pnpm test:e2e
```

E2E state in this stabilization: `playwright --list` shows 204 tests
in 12 files; the wrapper ends with exit 2 (`localhost:3001` ECONNREFUSED);
installed chromium headless shell 1255, required 1259; no
firefox/webkit; no Docker/Postgres/Redis; the user's database deliberately
unused.

After commit/push (with the owner's consent): pull, restart the application
and the click checklist below in a logged-in session.

### Owner click checklist (after pull + restart)

- [ ] Application start without errors; login works; no full-screen
      “checking session” on transitions; skeleton and title immediately (A08).
- [ ] Share on the first and last feed post — the popover not clipped,
      in dark and light; **bold** and ||spoiler|| render correctly.
- [ ] Explore: Community/Create & collect/Every day groups, posts first,
      no empty sections and no trending duplicate (A09, A20).
- [ ] Bookmarks/Events/Spaces/Boards/Feeds/Projects/Time Capsule/
      Notifications: list first, creation in a disclosure (A10, A22).
- [ ] Adding to collections and Boards via the picker, without a Post ID (A11).
- [ ] Settings: `?section=` in the URL, a refresh keeps the tab, sticky
      does not cover content (A12); toggles consistent with state (A13).
- [ ] Composer: auto-height, x/limit counter, labels, Escape closes
      Options; fullscreen 720 px with X (A14, A15).
- [ ] Post “…” menu: groups, separators, does not go off-screen (A16).
- [ ] Right rail: a real search with suggestions; no rail in Messages
      and Settings (A17).
- [ ] Messages: master–detail, actions in “…”, collapsible filters; mini-chat
      and Feedback without collisions (A18, A19).
- [ ] Search: one tab system, no “Search 2.0”, results for a phrase
      with diacritics and a #tag (A03, A21).
- [ ] Feed: views ≥1, a quote card, end of feed, empty Following
      with a hint, fast clicks without double actions (A23).
- [ ] Ctrl+K: 26 sections + Stories + Groups, without duplicates; shortcuts `g+m`
      (Messages) and `g+i` (Media), no reaction while typing (A24, A25).
- [ ] No “2.0/3.0/server mail” jargon and raw UA/IP; dates and numbers
      in the UI language (A26); focus visible during Tab navigation (A27).
- [ ] Studio: a chart with axes/range or an empty state (A28);
      “Show on map” off by default (A29).
- [ ] Profile: View as without the email and owner actions (A01); drafts without
      duplicates (A04); the profile form prefilled (A05).
- [ ] A scheduled post: no notifications before publication (C01); a private
      account: followers/following lists unavailable to strangers (C02).
- [ ] Dark/light, thread and group fullscreen, story viewer — paths
      unverified in the audit and stabilization.
