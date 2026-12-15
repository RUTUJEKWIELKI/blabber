# incommon Chat — architecture and boundaries

Communication system: 1:1 DMs, group chats, broadcast channels, Live Rooms,
1:1 WebRTC calls, and extras (Stories, Notes, Events, Spaces,
Boards/Moments, Custom Feeds, Common Ground, Creator Studio, Wrapped,
Local, Music, Collaborations, Bookmarks Pro).
Source specification: `docs/chat-spec.md`.

## Layers

- **DB** (`packages/db/prisma/schema/`): `Conversation` (dm|group|channel),
  `ConversationParticipant` (role, status active/request/invited/left/removed,
  nickname, folder, archive, pin, mute, wallpaper, color, lastReadAt),
  `Message` (text/media/reply/forward/poll/sticker, edit,
  tombstone after deletion, pin, scheduledAt, expiresAt), `MessageReaction`,
  `FavoriteMessage`, `CallLog` + `CallSignal`, `LiveRoom` + participants +
  room messages, `Story`/`StoryView`, `Note`, `Event`/`EventRsvp`,
  `Interest`/`UserInterest`, `CustomFeed`, `Board`/`BoardItem`,
  `PostCollaborator`, `Space`. Migration: `20261214210000_chat`
  (additive, not applied — like the previous ones; before deploy
  `db:generate` + migration/`db:push`).
- **API** (`packages/api/src/routers/chat.ts`, `extras.ts`): tRPC,
  `protectedProcedure` only. Permissions in pure helpers
  `lib/chat.ts` / `lib/extras.ts` (node:test tests).
- **Realtime**: SSE `GET /events` (`apps/server/src/realtime.ts`), session
  cookie auth, 25 s heartbeat. In-process bus
  (`packages/api/src/lib/realtime.ts`) — **single-instance**: with several
  server instances, events do not pass between them (Redis
  pub/sub is the target). The UI has polling fallback (list, active conversation, call signals).
- **Media**: the existing presigned S3 PUT, purpose `chat` (images, mp4/webm,
  audio webm/mp3/ogg/m4a, pdf/txt/zip; 25 MiB) and `story` (images, 8 MiB).
  Voice messages: `MediaRecorder` in the browser. Stickers/GIFs: built-in
  emoji set, no external API.

## WebRTC calls

1:1 audio/video, screen sharing (`replaceTrack`), picture-in-picture,
mute/camera. Signaling (offer/answer/ICE/hangup/reject) via
`chat.signal` + SSE/polling `chat.pollSignals`; history and missed calls
in `CallLog`. ICE: Google's public STUN by default; TURN optionally from the server
env:

```bash
WEBRTC_TURN_URL=turn:turn.example.com:3478
WEBRTC_TURN_USERNAME=...
WEBRTC_TURN_CREDENTIAL=...
```

Without TURN, calls from behind a symmetric NAT may fail to connect.
Group calls and Live Rooms media require an SFU (e.g. LiveKit/mediasoup)
— **not implemented**; Live Rooms work as text (host/speaker/
listener roles, hand raise, reactions, chat, scheduling), and the UI says so plainly.

## Security and privacy

- Message requests: a DM to a private account / with `chatWhoCanMessage`
  set to something other than `everyone` starts as a request (max 1 message before acceptance).
  Controls for who can message/call, read receipts, and activity status
  are in the chat privacy settings. Blocks apply in DMs and calls.
- Antispam: limit of 20 new DMs / 24 h per user.
- Group/channel invites: a link with a token (no QR — a link + a code to
  copy).
- Disappearing messages: `expiresAt` filtered on read; objects
  in S3 are not automatically deleted (no GC).
- Scheduled messages: visible after their time when fetched; there is no
  publishing scheduler, so there is no realtime event at send time.

## E2EE — infra stage, deliberately not implemented

Messages are **not** end-to-end encrypted, and the UI does not suggest otherwise.
Proper E2EE requires a proven protocol (Signal Double Ratchet /
MLS), device key management, identity verification, and multi-device
support — that is a separate infrastructure project, and home-grown cryptography
would be worse than none. Transport is protected by HTTPS, and access to content
is restricted by participant permissions on the API side.

## Common Ground

A user's interests (a catalog of 24 slugs, names translated in the UI)
are matched against people, public groups/channels, events, and discussions
(hashtags). Every match carries a list of shared interests
(`shared`) — the UI shows "you share: …". People scoring: interest
coverage + Jaccard (`lib/extras.ts`, tests). With no interests,
the page asks the user to pick some, and Discover People shows popular users.
