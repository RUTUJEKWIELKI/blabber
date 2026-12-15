# Production verification (Stage 8)

Requires a machine with Docker. None of this was done in the assistant's
execution environment (no Docker/Postgres) — statuses in
`docs/IMPLEMENTATION_STATUS.md`.

## 1. Infrastructure and migrations on a clean database
```bash
cp .env.example .env   # fill in the dev secrets
docker compose up -d postgres redis minio livekit coturn
pnpm install
./scripts/verify-migrations.sh   # WARNING: resets the database pointed to by DATABASE_URL
pnpm run db:generate
```
Check: all migrations `applied`, the `assets` bucket exists (minio-init),
LiveKit responds on port 7880, coturn listens on 3478/udp.

## 2. Application
```bash
pnpm dev   # web + server
```
Or the compose profile: `docker compose --profile app up -d --build`.

## 3. Playwright E2E
```bash
pnpm add -Dw @playwright/test   # one-time
pnpm exec playwright install chromium
pnpm exec playwright test -c e2e/playwright.config.ts
```
Scenarios: registration+post, languages, chat between two accounts, photo
upload (MinIO), offline. Projects: desktop/tablet/mobile.

## 4. Manual checklists
- WebRTC 1:1 and group LiveKit between two browsers/networks
  (UDP/TURN from outside the LAN), waiting room, broadcaster/viewer broadcast.
- Two server instances + REDIS_URL: a message from instance A arrives
  through instance B's SSE; the scheduler publishes once (claim).
- Permissions: private account, friends-only posts (feed/extras/embed),
  a subscriber channel cannot post, admin/moderator/user, suspension+appeal,
  maintenance mode, profile field visibility.
- 6 languages: switch each one, audit `node scripts/check-i18n.mjs`.
- Offline/reconnect: turn off the network mid-chat, the message is sent
  after it returns without a duplicate.
- Performance/a11y: Lighthouse on home/messages/admin, keyboard navigation,
  a screen reader on chat and the command palette.
