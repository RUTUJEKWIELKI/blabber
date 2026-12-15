# Mega update — 2026-12-13

A complete styling (design system v2) and functional update of incommon.
Visual details: `docs/design-system.md`.

## What was added

### Design
- New palette: warm paper + ink + deep green `#175E4C`
  (dark theme: `#121613` + `#7FC8A9`), calculated WCAG AA contrasts.
- Serif display (system, no font downloads) in headings, the wordmark
  and the composer; smaller radii; flat surfaces.
- Avatars with a deterministic color from the name hash (6 tokens).
- Shell: navigation with icons (Home, Search, Notifications, Bookmarks, Profile),
  unread notifications badge (60 s polling), right rail with trending
  hashtags and people suggestions from the real API, mobile bottom bar with 5 items.
- Rebuilt: feed, post-card, composer, profile, search, post page,
  settings, landing (the "Bookmarks, notifications, and hashtags" section),
  auth shell on tokens (removed hardcoded `#14273e` / `#91B5FF`,
  the panel uses the nested `.dark` theme).

### Features (full stack)
- **Bookmarks:** `Bookmark` model, `post.toggleBookmark`,
  `bookmarkedOnly` filter, `/bookmarks` route, tab on your own profile.
- **Notifications:** `Notification` model (LIKE / REPLY / FOLLOW / MENTION),
  `notification` router (list with cursor, unreadCount, markRead, markAllRead),
  `/notifications` route. Created on like (not on unlike and not to yourself),
  reply, follow and `@username` mention (no duplicates; the thread author
  gets REPLY instead of MENTION).
- **Post editing and pinning:** `Post.editedAt`, `Post.pinnedAt`,
  `post.update`, `post.togglePin` (one pinned post per profile,
  top-level only), inline editing, Edited / Pinned markers,
  pinned post above the profile tabs.
- **Hashtags and mentions:** shared parsers in `packages/api/src/lib/text.ts`
  and `apps/web/src/lib/post-text.ts` (unit tests in web),
  `post.trendingHashtags` (last 7 days, top 8), `hashtag` filter in `post.list`,
  rich text in posts and bio: URL, `#tag` → search, `@user` →
  `/users/by-username/$username` (new route, profile by username).
- **Feed:** Latest / Top sorting, infinite scroll + Load more button,
  Refresh button, `likedById`, `repliesByAuthorId`, `pinnedOnly` filters.
- **Profile:** Posts / Replies / Likes / Bookmarks tabs (your own),
  followers/following lists (`user.followers`, `user.following`,
  offset pagination), people suggestions (`user.suggestions`).
- **Search:** `?q=` parameter (linkable), `#hashtag` and `@username` handling,
  recent searches in `localStorage`, Follow button next to people,
  trending hashtags on the empty state.
- **Composer:** draft autosave in `localStorage` (separate for a post
  and a reply), character counter ring, draft cleared after publishing.
- **PostCard:** bookmark, copy link, inline editing, pinning,
  optimistic like/bookmark with rollback on error.
- **Keyboard shortcuts:** `n`, `/`, `?` (help dialog), `Esc`;
  inactive while typing in fields.
- **Settings → Appearance:** comfortable/compact feed density
  (`localStorage`, `data-density` on `<html>`).

## Database — how to apply

Schema changes: `packages/db/prisma/schema/schema.prisma`
(`Bookmark`, `Notification`, `NotificationType` enum, `Post.editedAt`,
`Post.pinnedAt`) and relations in `auth.prisma`.
Hand-written SQL migration:
`packages/db/prisma/migrations/20261213120000_mega_update/migration.sql`.

On an environment with database access, one of the two:

```bash
pnpm run db:generate   # generate the Prisma client after the schema change
pnpm --filter @blabber/db db:migrate:deploy   # apply the migration
# or in dev:
pnpm run db:push
```

The migration is additive (new tables/columns, deletes nothing), so old
data stays. **Błażej's decision:** when to apply it in production —
without it the new endpoints (bookmarks, notifications, pin/edit) will return errors,
and the feed will only work if the `editedAt`/`pinnedAt` columns exist
in the database (serialization uses them), so the migration is required before deploying
this code.

## Product decisions made independently

- Accent: deep green instead of the previous blue — "common ground",
  distinguishes incommon from generic blue microblogs.
- A mention links to the real profile by username (new route),
  not to search.
- One pinned post per profile; pinning another one removes the previous one.
- Editing a post does not send notifications about new mentions (only publishing does).
- The hashtag filter uses `contains "#tag"` (Prisma/Postgres `ILIKE`),
  so `#new` will also find `#newyork`. Exact token matching would require
  a separate hashtag table — deliberately postponed.
- Top sorting + cursor pagination by `id` may, on like ties,
  show a post twice or skip it; acceptable at MVP scale.
- Feed density and drafts are local (localStorage), not synced
  between devices.

## Verification (local environment, 2026-12-13)

- `apps/web` vitest: all tests pass (numbers in the final report),
  including the fixed baseline fail (double brand link in the shell —
  the desktop link now has a separate aria label).
- `apps/web` vite build: OK (large entry chunk warning, pre-existing).
- Typecheck: `packages/ui` OK; `apps/web`, `packages/api`, `packages/db`
  stop only on the missing generated Prisma client
  (`../prisma/generated/client`) — `prisma generate` in this environment fails
  on downloading the engine (ECONNRESET), just like dependency installation.
- NOT verified: operation on a live Postgres database (no database and no Prisma
  client), the SQL migration on a real database, rendering in the browser
  (screenshots, 200% zoom, keyboard end-to-end). jsdom tests cover routes
  and components, but do not replace visual checking.
