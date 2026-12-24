# Performance (Stage Beta 4, 2026-12-16)

Measured with `vite build` in `apps/web` before and after this change
set (same machine, production build). No Lighthouse or database
numbers are quoted: neither was run (no browser/DB in this
environment) — scripts below produce them on a real setup.

## Bundle: before → after

| Chunk | Before | After | Notes |
| --- | ---: | ---: | --- |
| `index` (entry) | 1,347.49 kB (gzip 395.86) | 296.37 kB (gzip 90.70) + shared `i18n` chunk 248.28 kB (gzip ~73) | lazy dictionaries + vendor split; bundler also split pl/en into the shared i18n chunk |
| `live` route | 593.89 kB (gzip 155.98) | 14.57 kB (gzip 3.72) | livekit moved to lazy `room-stage` (580.46 kB, loaded only when a session is approved) |
| dictionaries de/es/fr/uk | inside `index` | 122.70 / 123.57 / 126.74 / 165.23 kB lazy chunks | only the selected language downloads; pl+en stay eager |
| `vendor-react` | inside `index` | 210.01 kB (gzip 65.57) | cache-stable across deploys |
| `vendor-router` | inside `index` | 79.69 kB (gzip 28.03) | cache-stable |
| `vendor-query` | inside `index` | 45.40 kB (gzip 13.74) | cache-stable |
| `social-app-shell` | 145.04 kB | 139.62 kB | command palette now lazy (first Ctrl/Cmd+K) |
| CSS `index` | 482.14 kB | 482.14 kB | unchanged; see audit doc |

Initial JS for a first visit is now roughly
`index + i18n + vendor-react + vendor-router + vendor-query`
≈ 880 kB (gzip ≈ 271 kB) plus the matched route chunk, versus a
single 1,347 kB (gzip 396 kB) entry before — and repeat visits reuse the
vendor chunks from cache. Total `dist` grew slightly (3.7 → ~3.9 MB)
because lazy chunks duplicate a small runtime; what matters is what
a given page downloads.

How:

- **Lazy i18n dictionaries** (`apps/web/src/lib/i18n/index.ts`):
  pl/en eager (primary audience + fallback), de/es/fr/uk via dynamic
  `import()` in `loadDictionary`, triggered by `useLanguage`;
  English shows until the chunk arrives. Tests preload with
  `loadAllDictionaries()`.
- **Lazy heavy components**: `RoomStage` (livekit-client) in
  `live-page.tsx`, `CommandPalette` in `social-app-shell.tsx`
  (rendered only when open). Admin/studio/messages were already
  route-split by the TanStack Router plugin (`admin` 55.60 kB,
  `studio` ~6.7 kB, `messages` 15.06 kB chunks).
- **Vendor chunks** in `apps/web/vite.config.ts` (`manualChunks` for
  react/router/query).
- **Memoized `PostCard`** and `content-visibility: auto` on feed
  cards (cheap virtualization for long infinite feeds; keeps
  find-in-page/focus/scroll restoration).
- **React Query defaults**: `staleTime` 30 s, `gcTime` 5 min
  (`apps/web/src/utils/trpc.ts`); polling queries keep their own
  `refetchInterval`, mutations/realtime invalidate explicitly.
- **Client-side image compression** (`apps/web/src/lib/upload.ts`):
  images over 300 kB are downscaled (post/banner ≤2048 px, story
  ≤1440, avatar ≤512) and re-encoded to WebP q0.82 via canvas before
  the presigned PUT. GIF/AVIF untouched; any failure or a larger
  result uploads the original.

## API / database

N+1 fixes in `packages/api/src/routers/chat.ts` (output shapes
unchanged):

- `listConversations` / `listRequests`: 3 queries **per
  conversation** (participants, last message, unread count) → 3
  queries **total** (`summariesFor`: batched participants,
  `DISTINCT ON` last messages, unread `groupBy`).
- `unreadCount`: one `count()` per conversation → one `groupBy`.
- `channelCatalog`: 2 queries × up to 100 channels → 2 queries total.
- `listLiveRooms`: 2 queries × up to 100 rooms → 2 queries total.
- `addMembers`: up to 100 sequential upserts → `createMany`
  (skipDuplicates) + one `updateMany` reactivation.

Indexes: migration `20261216040000_perf_indexes` (additive, **not
applied** to any live DB) + matching `@@index` entries in the Prisma
schema: feed (`parentId, scheduledAt, createdAt`), `quotedPostId`,
scheduled scans, likers/bookmark-collection/notification-type/
repost ordering, channel catalog (`type, isPublic, lastMessageAt`),
message unread/thread (`conversationId, deletedAt, createdAt`) and
expiry/scheduled scans, `user.createdAt`. Plus `pg_trgm` GIN indexes
for the `contains … insensitive` search queries (post content, user
name/username, conversation name, message content). The mapped Prisma
indexes specify `type: Gin` and `ops: raw("gin_trgm_ops")` to match
the existing SQL. Apply the migration history, not `db push`: the
migration installs the required PostgreSQL extension before the indexes.

Cursor pagination already existed for feed, notifications and chat
messages; no new pagination was added (see audit doc for
`listConversations`).

## Core Web Vitals

Field measurement is **off by default**. The production web build must have a valid public
`VITE_WEB_VITALS_ENDPOINT` (HTTPS, or HTTP loopback for local testing, no credentials,
query, or fragment), and the visitor must allow performance reports. With no configured
collector there is no banner, no performance observer, and no network report.

The public `/cookies` page works without an account. It distinguishes session cookies
and browser storage for features the visitor uses (e.g. appearance, drafts and offline
files) from optional measurements. Allow and refuse are separate, equally available choices.
A choice is stored in this origin's localStorage as `incommon:privacy-choice:v1` for up
to 180 days of validity, bound to the exact collector URL. There is no account identifier.
Clearing site data resets the choice. A changed collector requires fresh consent. Revoking on
`/cookies` stops observers and future reports; it cannot recall data already received.
It does not sign the visitor out or erase drafts. Storage failures fail closed.

The dependency-free observer measures supported LCP/CLS/interaction timings only after
opt-in; it does not replay buffered pre-consent entries. On page hide, the collector
receives a credentialless, referrerless JSON POST with no redirects or retries:
`{ samples: [{ name, value, rating, path }] }`. The path is an allowlisted route group,
never a raw URL, search query, handle or invitation. Auth/identity flows, the preference page and both ordinary and secure message workspaces
are excluded, even when the browser has opted in. Your endpoint must accept POST and, if cross-origin, the relevant CORS
preflight. Choose a trusted collector, document its operator/retention, and avoid identifying
individual visitors in server logs. This browser control does not manage hosting, CDN logs
or independently deployed monitoring scripts.

## Benchmarks & Lighthouse (run on a real setup)

```sh
# Disposable database only — seeds synthetic perf-bench rows.
pnpm add -Dw pg   # driver for the bench script
DATABASE_URL=postgres://... node scripts/perf-bench.mjs --seed --bench --clean
# or: pnpm perf:bench --seed --bench --clean

# Lighthouse against a production preview:
pnpm --filter web build
pnpm --filter web exec vite preview --port 4173   # separate shell
node scripts/lighthouse.mjs http://localhost:4173/
```

Record the real medians/scores here after running; do not estimate.

## Limitations

- Build sizes are from this environment's `vite build`; gzip figures
  are Vite's estimates, not a CDN's.
- No live DB: index and N+1 changes are verified by code review and
  unit tests, not `EXPLAIN ANALYZE`. The migration is not applied.
- CSS (482 kB) and the `mode-toggle` chunk (125 kB) remain the
  largest known leftovers; see `docs/audit-beta.md`.

## Request flood: session, SSE, polling (2026-12-14)

Symptoms from dev logs: `get-session` called repeatedly, `/events`
reconnect spam, tRPC batches taking 1–3 s. Root causes found by
grep/code reading (counts below are call sites, not timings):

- `SocialAppShell` is mounted per route (33 files), not once in the
  layout, and the `_auth` `beforeLoad` ran uncached on every
  navigation (plus intent preloads). Each navigation therefore paid
  ≥2 `get-session` requests (beforeLoad + shell effect), on top of
  better-auth's `useSession` atom (6 call sites, ~1 s mount dedupe,
  refetch on every window-focus return).
- The shared EventSource already existed, but a subscriber mounting
  during the reconnect backoff called `ensureSource()` directly and
  bypassed the timer — every navigation retried a failing `/events`
  immediately.
- 16 `refetchInterval` sites polled unconditionally (6× 5 s, 2×
  15 s), even while SSE was delivering the same changes; chat event
  handlers and the composer invalidated **all** active queries
  (59 unscoped `invalidateQueries()` sites), so one message
  refetched shell/feed/everything in one batch.

Fixes:

- `lib/session-cache.ts`: one deduped, TTL-cached (60 s, never past
  session expiry) session read for imperative callers
  (`getSessionCached`); signed-out/error results are not cached;
  invalidation is wired to better-auth's `$sessionSignal`
  (sign-in/out, update-user, revoke, …) and the `useSession` atom
  seeds the cache. `refetchOnWindowFocus` is off for the atom.
  Direct `authClient.getSession()` call sites: 4 → 0 (only the
  cache fetches).
- `lib/realtime.ts`: the SSE lifecycle as a testable hub — one
  connection for all 5 `useChatEvents` subscribers, backoff
  (1 s → 30 s, jitter) that remounts cannot bypass, no connect
  attempts while the tab is hidden (deferred to visibility), 5 s
  close grace for navigation/StrictMode remounts, duplicate-id and
  stale-source guards, `resync` dispatch after reconnect.
- Polling is now fallback-only: 9 sites use
  `pollIntervalMs(connected, fast, slow)` (5–15 s while SSE is down,
  15–60 s safety net while it is up); the duplicate
  `listConversations({})` interval in the "all" folder is off;
  channel catalog 30 s → 60 s. Interval refetches never run in a
  hidden tab (`refetchIntervalInBackground: false`, explicit).
  Intentionally unchanged: call signal polling (1.5 s, only during
  a call), live-page participants (5 s while in a session), admin
  auto-refresh (opt-in), notification unread + feed new-since
  (60 s, no SSE coverage).
- Chat event/mutation invalidations are scoped to
  `[["chat"]]`/`[["etap1"]]` (unscoped sites 59 → 52; the rest are
  user-action mutation handlers outside this pass).
- Global `staleTime` 30 s → 60 s; shell unread queries use
  `refetchOnMount: false` (interval + SSE keep them fresh), so
  route remounts reuse the cache instead of refetching.

Regression tests: `lib/session-cache.test.ts` (dedupe, TTL, expiry,
no-cache-on-signed-out, invalidate/force races, seed) and
`lib/realtime.test.ts` (single connection across remounts, backoff
not bypassed by remounts, hidden-tab deferral, resync, dedupe).
Not verified live against a running server/browser in this pass;
request counts above are from grep, and no timings are claimed.

For write-path measurements, browser acknowledgement semantics and reproduction, see [Publishing, likes and messages](./interaction-performance.md).
