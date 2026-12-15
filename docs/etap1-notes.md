# Stage 1 — finishing chat: implementation notes

Statuses: 🟡 implemented and verified by local tests (without a live
database/bucket/Redis) · 🟠 works after configuration/migration · 🔵 a
deliberate limitation.

**Before deploying (like previous stages):** `db:generate` + the
`20261215010000_etap1` migration (or `db:push`). Without this, the etap1
tables do not exist: the worker logs a tick error and retries, message
reading degrades to the legacy `mediaUrl`, but sending with
`clientMessageId`/`mediaKey` requires the `message_meta` table. The Prisma
CLI in the assistant's environment did not download the engine
(ECONNRESET), so the schema was not validated with `prisma validate` and
the client was not generated.

## Schema decision

`schema.prisma`/`auth.prisma` were shared with parallel stages, so the new
Message fields (clientMessageId, mediaKey, publishedAt) live in a side
table, `MessageMeta` (`packages/db/prisma/schema/etap1.prisma`), and
cross-model ids are plain TEXT without FKs (the admin.prisma convention).
The only real relation: Sticker → StickerPack.

## Items

1. 🟡 **Scheduler** — `apps/server/src/worker.ts` (15 s interval,
   `WORKER_DISABLED`/`WORKER_INTERVAL_MS`, start/stop, no overlapping
   ticks) + `packages/api/src/lib/worker.ts`: publishing scheduled messages
   (an atomic `MessageMeta.publishedAt` claim via updateMany / unique
   create) and channel/feed posts (`Post.scheduledAt`, an updateMany claim,
   a `createdAt` bump like publishNow), SSE `message` / `post-published`
   after publishing, push to recipients. Pure selection logic in
   `lib/jobs.ts` (tests).
2. 🟡 **Job queue** — the `Job` model (type/payload/status/attempts/
   maxAttempts/runAt/dedupeKey/lastError/lockedAt/lockedBy), an updateMany
   claim (pending + stale-lock running), retry with backoff 30 s→30 min,
   types `cleanup-expired`, `s3-delete`, `push-send`, `publish-message`,
   `publish-post`.
3. 🟡 **Cleaning up expired items** — hard deletion of messages after
   `expiresAt` (+ meta, channel comments), expired Story/Note, `s3-delete`
   jobs only for `uploads/...` keys tied to deleted messages; the handler
   checks references (meta, legacy mediaUrl, stickers, posts,
   avatar/banner) and deletes only unused ones. `lib/s3.ts`:
   `deleteObject`, `isSafeUploadKey`, `extractUploadKey`, batch presigned
   GET (presigned GET already existed).
4. 🟠 **Redis Pub/Sub** — `ioredis` installed into `@blabber/api`;
   `REDIS_URL` enables the bridge in `lib/realtime.ts` (channel
   `incommon:realtime`, envelope {id, origin, userIds, event},
   deduplication by id, own echo ignored). Without `REDIS_URL`, in-memory
   as before. Codec and deduper tests; live Redis not tested.
5. 🟡 **Invite QR codes** — the `qrcode` dependency (+ `@types/qrcode`) in
   web, `apps/web/src/lib/qr.ts` (byte mode, ECC M, SVG currentColor), UI
   next to the link in group/channel settings. Structure/finder tests.
6. 🟡 **Channel comments** — the `ChannelComment` model, API
   `etap1.channelComments/addChannelComment/deleteChannelComment` (a
   subscriber = an active participant can comment; a non-subscriber of a
   public channel must subscribe first; deletion: author or moderator), SSE
   `channel-comment`, a thread UI under the channel post.
7. 🟠 **GIFs** — a Tenor (`TENOR_API_KEY`) / Giphy (`GIPHY_API_KEY`) proxy,
   `etap1.gifSearch` returns `{configured:false}` without a key; the button
   and picker in the composer render only when configured. Sent as
   `mediaType:"gif"`.
8. 🟡 **Custom stickers** — `StickerPack`/`Sticker`/`StickerPackInstall`,
   CRUD + upload via presign `purpose:"sticker"` (images, 2 MiB), sent as
   `mediaType:"sticker"`, sharing via a `/messages?stickerPack=<token>`
   link (banner + install), token rotation. Stickers are public by design
   (shareable) — a permanent `imageUrl`, `imageKey` for cleanup.
9. 🟡 **Private attachments** — the composer sends only `mediaKey`;
   `Message.mediaUrl=null`, the key in `MessageMeta`; reading
   (messages/search/gallery/fetch DTO) returns a presigned GET with a 1 h
   TTL in batches. Old `mediaUrl`s work unchanged. Forward copies the key
   (the reference protects the object from s3-delete). 🔵 The bucket can
   still serve the object publicly if it is public — privacy comes from the
   lack of a permanent URL and an unguessable key; full privacy requires a
   private bucket.
10. 🟠 **Web Push** — the `web-push` dependency (+ types), VAPID env
    (`VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT`), `PushSubscription`,
    `etap1.pushPublicKey/pushSubscribe/pushUnsubscribe/pushTest`, sending
    in the `push-send` job (404/410 removes the subscription), SW `push`/
    `notificationclick`, UI in chat privacy settings. Without keys:
    `configured:false` + a message. Push enqueued on a new message (also a
    scheduled one after publishing), dedupe per message.
11. 🟡 **Chat client** — SSE reconnect with exponential backoff + jitter, a
    `resync` event after reconnecting (refetch + markDelivered), event
    deduplication by id, `clientMessageId` (unique per
    conversation+author, the API idempotent also under races), optimistic
    messages sending/sent/delivered/read/error + retry, history
    virtualization (windowing groups >40, `lib/chat-sync.ts` + range
    tests).
12. 🟡 **Device synchronization** — `ParticipantSync`
    (lastDeliveredAt/lastReadAt), `etap1.markDelivered/syncState`, SSE
    `delivered`/`read`/`message-edited`/`message-deleted`, refetch after
    reconnect; statuses from other participants' watermarks.

## i18n

44 new `etap1.*` keys × 6 languages (pl/en/de/es/fr/uk), inserted before
the closing of the dictionary objects; `node scripts/check-i18n.mjs` clean.

## Env (apps/server/.env.schema, all optional)

`REDIS_URL`, `TENOR_API_KEY`, `GIPHY_API_KEY`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `WORKER_DISABLED`,
`WORKER_INTERVAL_MS`.

## Dependencies added

`@blabber/api`: `ioredis`, `web-push`, dev `@types/web-push`.
`web`: `qrcode`, dev `@types/qrcode`. (local pnpm, `--ignore-scripts`.)

## Evidence

- node:test API: jobs 7 + redis 5 + worker 3 + etap1-libs (gif/push) 5 +
  s3 (including 5 new) + chat — 49/49 total in one run.
- vitest web: 133/133 (baseline 121 + 12 new chat-sync/qr).
- `node scripts/check-i18n.mjs`: clean.
- `vite build` web: OK (routeTree regenerated).
- tsc `@blabber/api` and `apps/server`: clean apart from the missing
  generated Prisma client (`../prisma/generated/client`) and errors in
  another agent's `routers/live.ts`.
- Not verified live: database/migration, S3 bucket, Redis, Tenor/Giphy,
  real push, scanning a QR code with a phone, rendering in the browser.
