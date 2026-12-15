# Beta 5+6 — everyday life + shared features (2026-12-16)

Scope: Notification Center 2.0, Search 2.0, Media Center, personalization
and Common Goals / Polls / Map / Journal / Challenges / Rewind.
No commits as part of this stage (integration on the orchestrator's side).

## Models and migration

- Schema: `packages/db/prisma/schema/beta5.prisma` (17 models, conventions
  like `unique.prisma`: string enums validated with zod, ids from other
  files as plain TEXT, relations only within the file).
- Additive migration: `20261216050000_beta_daily` — **not applied to
  any database**. Before deploy: `db:generate` + migration/`db:push`.
  Some reads have `.catch(() => [])`, so a missing migration degrades
  the Beta 5+6 panels instead of crashing existing pages; writes require
  the tables.

Models: `NotificationPref`, `NotificationSnooze`, `ThreadMute`,
`NotificationDigest`, `SearchHistory`, `SavedSearch`, `SearchAlert`,
`MediaPref`, `UserPersonalization`, `GoalCheckin`, `CommonPoll` +
`CommonPollOption` + `CommonPollVote`, `MapOptIn`, `JournalEntry`,
`Challenge` + `ChallengeParticipant`.

## API (`packages/api/src/routers/beta5.ts`, `beta5` router)

- Notifications: `notifCenter` (type+day groups, snoozed, muted
  threads, read history, preferences, quiet hours by the client's local
  minute, latest digest, search alerts),
  `notifSavePrefs`, `notifSnooze`/`notifUnsnooze`, `notifMuteThread`,
  `notifQuickReply` (creates a reply + REPLY notification, marks
  the source as read), `notifDigestRead`.
- Search: `searchAll` (people, posts, communities=Space,
  public channels, events, media, hashtags, suggestions,
  did-you-mean levenshtein, date and media-only filters; mute/block/hidden/muted-words
  and private account exclusions as in the feed),
  `searchRecord`/`searchHistoryList`/`searchHistoryClear` (server-side
  history, cap 50), `savedSearchList/Create/Update/Delete`,
  `searchAlertsRead`.
- Media: `mediaPrefs`/`mediaSavePrefs`, `mediaLibrary` (scope
  mine/all, with a gallery from `PostMetaSocial`), `mediaReorderGallery`
  (author only, only a permutation of current URLs, updates
  `gallery` and `imageUrl`).
- Personalization: `personalization` (read = export),
  `personalizationSave` (write = import; validation of #rrggbb colors,
  modules, default page, shortcuts).
- Common: `goalsWithProgress`/`goalCheckins`/`goalCheckinAdd`
  (on the existing `CommonGoal` from Stage 4), `pollsList`/`pollCreate`/
  `pollVote`/`pollDelete` (single/multi/ranked-Borda, anonymous ones never
  expose voters), `mapMe`/`mapSave`/`mapRegions`/
  `mapPeople` (region only, opt-in, no coordinates),
  `journalList` (mine/shared/public + month)/`journalSave`/
  `journalDelete`/`journalExport`, `challengesList`/`challengeCreate`/
  `challengeJoin`/`challengeCheckin`/`challengeDelete`,
  `rewind` (month or year; posts, active days, hashtags, posts by
  month, most liked, likes/follows/bookmarks/reposts,
  journal entries, challenges).

Pure helpers + job runners: `packages/api/src/lib/beta5.ts`
(tests `beta5.test.ts`, 13).

## Jobs

New types in the `Job` queue: `weekly-digest`, `search-alerts`
(`lib/jobs.ts`, handlers in `lib/worker.ts`, enqueue hourly with
dedupe in `workerTick`).

- `weekly-digest`: for users with the summary enabled, on their
  `digestDay` (UTC day), a summary of the last 7 days into
  `NotificationDigest` (unique user+periodStart, idempotent).
- `search-alerts`: for saved searches with an alert, counts new posts
  since `lastAlertAt`, writes a `SearchAlert` and moves the watermark.

Limitation: digest day/hour and quiet hours — quiet hours counted from
the client's local minute; digest by UTC day (no user timezone in
the database).

## UI (Design v3, i18n `beta5.*` ×6, 185 keys)

- `/notifications`: `components/beta5/notification-center.tsx` panel
  above the classic list (groups, snoozed/muted/history tabs,
  quick replies with presets, snooze 1h/8h/1d, thread mute,
  quiet hours/digest/presets form, digest and alert banners).
- `/search`: `components/beta5/search2.tsx` panel under the classic
  results (server history, saved + alerts, category tabs,
  date/media filters, did-you-mean, suggestions, `<mark>` highlighting).
- `/media`: `components/beta5/media-center.tsx` — photo library from
  posts, lightbox (zoom with buttons and double-click, arrows, Esc),
  video player from a URL (speed, PiP, WebVTT subtitles from a URL,
  autoplay/data-saver from preferences), canvas editor (rotation, center-crop
  cropping 1:1/16:9/4:5, brightness/contrast/saturation/grayscale/
  sepia, PNG download), ordering of your own gallery photos.
- `/personalize`: `components/beta5/personalize.tsx` — custom theme
  (accent/background/radius as CSS variables), auto-theme by hour
  (next-themes), More menu modules (visibility + order), default
  page (redirect once per session from `/home`), `g+key` shortcuts,
  JSON export/import. The shell applies personalization globally
  (`social-app-shell.tsx`: `beta5.personalization` query,
  `applyPersonalization`, More menu ordering, custom shortcuts).
- `/common?tab=goals|polls|map|journal|challenges|rewind`:
  `components/beta5/common-social.tsx` (goals with progress and check-ins
  + existing creation/join from Stage 4, polls, region map as
  a list with bars + people in the region, challenges) and
  `common-journal.tsx` (journal with a monthly calendar,
  visibility and sharing by id, JSON export; monthly/yearly Rewind).
- Navigation: More → Common / Media / Personalize.

Web helpers: `apps/web/src/lib/beta5.ts` (tests `beta5.test.ts`, 10).

## Limitations (plainly)

- Migration not applied; no live database or browser
  verified (no Docker/Postgres in the environment).
- Media: posts hold photos (no video field in `Post`), so the
  video player works on a URL provided by the user; subtitles
  only from an external WebVTT file. The canvas editor requires CORS from the photo
  source — when blocked it shows an error instead of a dummy. Cropping
  is center-crop, with no free dragging.
- The map is a list of regions with bar visualization, not a geographic map
  (deliberately: region only, no exact location).
- Journal sharing by user id (no people search in the
  form); followers/public visibility enforced in the API.
- Digest by UTC day; search alerts count posts by content
  (contains), without `from:`/`#` operators in the saved query.
- Quick reply replies in the source post's thread; presets are
  per user, not per conversation.
- Personalization: the custom theme overrides the `--primary`,
  `--background`, `--radius` variables on `<html>`; hidden modules concern the
  More menu (main navigation unchanged), the default page works once per
  browser session.
