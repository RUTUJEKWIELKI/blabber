# Performance (Etap Beta 4, 2026-12-16)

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
name/username, conversation name, message content) — Prisma cannot
express these, so `prisma migrate dev` may propose dropping them as
unmanaged; do not accept that.

Cursor pagination already existed for feed, notifications and chat
messages; no new pagination was added (see audit doc for
`listConversations`).

## Core Web Vitals

`apps/web/src/lib/web-vitals.ts`: dependency-free LCP/CLS/INP via
`PerformanceObserver` (session-window CLS), started in production
from `main.tsx`. Samples land on `window.__incommonVitals`; set
`VITE_WEB_VITALS_ENDPOINT` to also `sendBeacon` them as JSON
(`{ samples: [{ name, value, rating, path }] }`). Nothing is sent by
default. Note: the varlock env schema (`apps/web/.env.schema`) does
not declare the variable yet — add it there (optional, public) when
enabling reporting so typed `ENV` picks it up.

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
