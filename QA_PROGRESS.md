# QA Progress — incommon stabilization (2026-12-14)

Working document tracking the stabilization work after the audit (`AUDIT.md`, findings A01–A29).
Full final report: `FINAL_QA_REPORT.md`.

## Starting state

- Base: master `7720889` (bug hunt: overlays, share popover, formatting, spoilers);
  local HEAD `dec23ca`.
- Scope of this stabilization: 107 changed files in the working tree, **without a commit and without a push**
  (owner's decision; commit/push only after his explicit consent for this package).
- Rules: no mock-ups or dead buttons, every feature with a working backend,
  zero hardcoded UI strings in 6 languages (pl/en/de/es/fr/uk), safe migrations,
  no destructive operations or production deployments, statuses reported with evidence
  and limitations. A build/tests alone do not constitute verification in the browser.
- E2EE: still absent (only the plan `docs/e2ee-plan.md`); do not declare E2EE.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 0+1 (earlier) | A01–A07, A13 — privacy, messages, search, drafts, profile, navigation, settings | PARTIALLY VERIFIED, pushed earlier (`a732180`) |
| Bug hunt (earlier) | Overlays, share popover, **bold**/spoiler formatting, toolbar | Pushed as `7720889` (locally `dec23ca`); not verified with a live render |
| 2 | A08–A12 — transitions, information architecture, lists first, post picker, settings in the URL | PARTIALLY VERIFIED / UNIT VERIFIED |
| 3 | A14–A22 — composer, fullscreen, post menu, rail, master–detail, mini-chat, Explore, Search, Notifications | PARTIALLY VERIFIED / UNIT VERIFIED |
| 4 | A23–A29 — feed, palette, shortcuts, microcopy/i18n, accessibility, charts, visual details | PARTIALLY VERIFIED / UNIT VERIFIED |
| 5 | Design system: tokens, scales, new primitives, unification, global responsiveness, `docs/design-system.md` | PARTIALLY VERIFIED (primitives not yet adopted by pages) |
| 6 | New defects C01–C15 found during stabilization (backend, races, pagination, SSE) | PARTIALLY VERIFIED / UNIT VERIFIED |
| 7 | Final tests + documentation (this file, `FINAL_QA_REPORT.md`, addendum in `AUDIT.md`) | Done; E2E not done (blockers below) |

No item A08–A29 or C01–C15 has the status "browser verified" — the implementation
environment had no live render of the logged-in application.

## Done

### A08–A29 (summary; details in `FINAL_QA_REPORT.md`)

- **A08** Transition skeleton after 120 ms, page title immediately, end of the full-screen
  "checking session".
- **A09** Explore groups sections: Community / Creating / Everyday, with descriptions,
  one entry point per feature. Limitation: the More menu in the shell is still flat.
- **A10** List first + creation form as a disclosure in: Bookmarks, Events,
  Spaces, Boards, Feeds, Projects, Time Capsule, Notifications.
- **A11** Post picker instead of a manual Post ID (also Boards).
- **A12** Settings: tab in the URL (`?section=`), sticky subnavigation, panels
  stay mounted.
- **A14** Composer: auto-height, character counter x/limit, icon labels,
  Options closed with Escape with focus returned.
- **A15** Composer fullscreen: 720 px column + a clear X.
- **A16** Post menu: action grouping, separators, collision handling (flip/shift).
- **A17** Right rail: a real search input with suggestions, a shared trending
  threshold ≥2, rail hidden in Messages and Settings.
- **A18** Messages: wider master–detail layout, actions in the "…" menu, collapsible filters.
- **A19** Mini-chat: actions on hover/focus; the Feedback button moves away from the mini window.
- **A20** Explore: posts first, empty sections hidden, end of trending duplication
  on xl.
- **A21** Search: one tab system, end of the name "Search 2.0", `scroll-mt`
  under the sticky header.
- **A22** Notifications: list first, settings after the list.
- **A23** Feed: views min. 1, compact counters, quote card, end-of-feed message,
  hint for an empty Following, optimistic update with rollback,
  rapid-click guard.
- **A24** Command palette: full index of 26 sections + Stories + Groups, deduplication,
  result grouping, empty state.
- **A25** Keyboard shortcut registry: `g+m` only Messages, Media `g+i`,
  guard for inputs/IME, conflict validation.
- **A26** Microcopy/i18n: end of "2.0/3.0/server mail" jargon in 6 languages,
  formatting utility, pluralization matrix, relative-time boundaries, device
  names instead of raw UA/IP.
- **A27** Accessibility: focus halo, disabled-state contrast, `prefers-reduced-motion`,
  post time as a link, labels in Journal.
- **A28** Studio chart: axes, range, empty state.
- **A29** "Show on map" opt-in (off by default), empty cards hidden, one avatar
  component, canonical hex notation.
- **A01–A07, A13** fixed earlier; regressions covered by the full final test
  suites (web 388/388, API 236/236).

### Design system

- Tokens: statuses, elevated, text-muted, border-strong, scrim; text-secondary
  contrast `#5F6B7A` ≥ 4.87:1.
- Scales: typography, spacing, radii, icons, motion, breakpoints.
- New primitives: Select, Switch, Radio, Badge, Avatar, Tabs, Alert, IconButton
  (**not yet adopted by pages** — a separate step).
- Unification of existing components; global responsiveness: `overflow-x: clip`,
  `dvh`, safe-area, 16 px input on mobile.
- `docs/design-system.md` rewritten.

### New defects C01–C15 (fixed)

- **C01 (P1)** Scheduled posts leaking through notifications → notifications
  only upon publication, idempotent.
- **C02 (P1)** Followers/following lists of a private account readable by strangers →
  privacy gate.
- **C03** `newSince` counted private authors.
- **C04** Race in toggles: P2002/P2025 ended in 500 → idempotent operations.
- **C05** Transactions: post edit, pin, block, follow-accept.
- **C06** `createCollection` masked errors.
- **C07** Channel `viewCount` grew with polling every 5 s → deduper with TTL.
- **C08** Feed: `nextCursor` null on an empty filtered page.
- **C09** Unstable pagination → tiebreaks (chat, likers, followers, editHistory,
  replies capped at 500).
- **C10** `authorStats`: time zone.
- **C11** `likers.isFollowing` and `safety.state` hardcoded `false`.
- **C12** React Query retried 4xx errors, and toasts were raw English
  messages → no retry on 4xx, localized messages.
- **C13** `reconcileMessages`: message order.
- **C14** Auth handler: stale `content-length`/`host`.
- **C15** SSE: EventSource never closed after the last listener → closing
  with a 5 s grace (coordinator integration).

### Final tests (evidence)

| Suite | Result | Baseline |
|---|---|---|
| Web vitest | **388/388** (39 files) | 336 |
| API | **236/236** | 221 |
| Vite build | OK | — |
| check-i18n | clean (0 hardcoded outside the allowlist) | — |
| E2E (Playwright) | **not done** | 204 tests / 12 files per `playwright --list` |

Bundle (dist): baseline 4 080 872 B / 122 assets / JS gzip 957 614 B →
after stabilization 4 120 669 B / 124 assets / JS gzip 967 311 B.
The delta (+39 797 B, JS gzip +9 697 B) contains all UI changes from this stabilization;
it is not a runtime performance measurement (Lighthouse/Web Vitals still unmeasured).

## Pending / open

- **E2E not done.** The wrapper ends with exit 2 (`localhost:3001` ECONNREFUSED —
  no running test application); installed chromium headless shell 1255,
  required 1259; no firefox/webkit; no Docker/Postgres/Redis in the environment;
  the user's database deliberately not used.
- Polling every 5 s still works despite SSE (to be removed after live SSE verification).
- Unnecessary server dependencies `@hono/trpc-server` and `zod` — removal requires pnpm
  and a lockfile update.
- Autocomplete works on a limited candidate window (300/500); ultimately an index
  in the DB.
- `enqueueJob`: dedupe after `done`/`failed` is a no-op (a repeat job with the same
  key will not run).
- Dead `sinceId` parameter.
- Orphaned plain-id records (without FK) — proposal: a job reporting orphaned
  records instead of silent cleanup.
- New design system primitives not adopted by pages.
- The More menu in the shell still flat (A09 partially).
- Search: dates only in additional results.
- Trending: threshold ≥2 (a deliberate decision; with low activity the section may be empty).
- No live render, viewport tests or browser tests (Firefox/WebKit).
- GitHub Actions CI blocked by the owner's account billing; limits were not bypassed.
- No E2EE (only a plan).
- Env-dependent features (incl. S3 upload untested on a real bucket,
  requires S3 env and bucket CORS — `docs/uploads.md`).

## Blockers

1. **Environment without Docker/Postgres/Redis** — no live backend, E2E,
   migration verification on a live database or render of the logged-in application.
2. **Playwright browsers** — chromium 1255 vs required 1259, no firefox/webkit.
3. **CI billing** — GitHub Actions does not start; to be checked by the owner
   (Billing & plans) and re-run.
4. **No consent to commit/push this package** — 107 files are waiting in the working tree.

## Next steps (order)

1. Owner: review the working tree, decide on committing/pushing the stabilization package.
2. After pulling: restart the application and run the manual click checklist from `FINAL_QA_REPORT.md`
   (share on the first/last post, dark, fullscreen, **bold**, ||spoiler||,
   paths A01–A29 and C01–C15) in a logged-in session.
3. E2E in an environment with Docker:
   `pnpm exec playwright install chromium firefox webkit`,
   `docker compose -f docker-compose.test.yml --profile app up -d --build`,
   `E2E_BASE_URL=http://localhost:3301 pnpm test:e2e`.
4. Owner: fix CI billing and re-run the workflow.
5. Only after live verification: remove the 5 s polling, adoption of design system
   primitives by pages, grouping of the More menu, cleanup of server dependencies
   (pnpm + lockfile), a job reporting orphaned records.
6. Separate projects, not part of the stabilization: E2EE, backup+restore, staging HTTPS,
   Lighthouse measurement.
