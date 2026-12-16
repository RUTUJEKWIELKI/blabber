# E2E RC1 — scenarios A–H and visual audit

Status: 🟡 **prepared, not run on a live environment.**
The execution environment had no services (Postgres/Redis/MinIO/LiveKit/
Mailpit) or Playwright browsers, so the scenarios were not executed.
Verified only statically (see "Static verification").

## What is in `e2e/`

| File | Scope |
| --- | --- |
| `helpers.ts` | Shared helpers: accounts (registration/sign-in, unique emails), `en` language via `localStorage["incommon:language"]`, Mailpit API, invitation/admin seed, posts, chat, TOTP (own HMAC implementation, no dependencies) |
| `playwright.config.ts` | `chromium` / `firefox` / `webkit` / `mobile` projects (Pixel 7); fake media for chromium+mobile (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, `--auto-select-desktop-capture-source`); `camera/microphone/notifications` permissions; artifacts on failure: `trace: retain-on-failure`, `screenshot: only-on-failure`, `video: retain-on-failure` → `test-results/` |
| `scenario-a-invite-onboarding.spec.ts` | A: registration via invitation, email verification via Mailpit, onboarding (4 steps), profile, first post |
| `scenario-b-social.spec.ts` | B: 3 accounts — public follow, private account + request acceptance, like, reply, quote, notifications |
| `scenario-c-chat.spec.ts` | C: DM, photo (upload), reaction, read receipt ("Seen"), edit, deletion, offline/online reconnect without a duplicate, block; C2: voice message from a fake microphone (chromium/mobile only) |
| `scenario-d-group.spec.ts` | D: group, adding a member, invitation by code, admin role, announcement, removing a member |
| `scenario-e-calls-live.spec.ts` | E: 1:1 video call between two contexts, mute/camera, screen sharing, disconnect; E2: LiveKit room (skip without `E2E_LIVEKIT`) |
| `scenario-f-moderation.spec.ts` | F: report → admin uphold `hide_post` → post hidden → author appeal (`post_removal`) → admin accepts → admin Unhide → post returns |
| `scenario-g-account-security.spec.ts` | G1: password reset via Mailpit; G2: 2FA TOTP + challenge at sign-in; G3: passkey via a virtual CDP authenticator (`chromium` project only); G4: devices/session revoke, data export (JSON), account deletion (grace + cancellation) |
| `scenario-h-offline-pwa.spec.ts` | H1: composer draft after reload; H2: offline send → "Not sent" → Retry after reconnect, exactly once; H3: offline page from the SW (production build only, otherwise skip with a reason); H4: PWA update prompt on a **mocked** `navigator.serviceWorker` |
| `visual-audit.spec.ts` | 9 pages × 5 resolutions (360×800, 390×844, 768×1024, 1366×768, 1920×1080) × light/dark theme × Polish/English/German languages; screenshots to `test-results/visual/<lang>-<theme>/`; assertion of no horizontal scroll (`scrollWidth <= clientWidth + 1`); `chromium` project only |
| `tsconfig.json` | E2E types (`tsc --noEmit -p e2e/tsconfig.json`) |

Earlier specs (`auth-post`, `chat-two-accounts`, `upload-offline`)
remain; they use the same helpers (`register`/`uniqueUser`).

Selectors: role/label/English i18n text (`apps/web/src/lib/i18n/en.ts`),
set before app start via an init script
(`incommon:language=en`, `vite-ui-theme` theme, beta tour dismissed via
`incommon:beta7-tour`). No `data-testid` in the app — chat messages
are located by the exact bubble text and the nearest ancestor with React/Reply/More options
actions (the most fragile selector, see limitations).

## Running locally

Required services: Postgres + Redis + MinIO (C/C2 uploads, photo in C),
optionally LiveKit + coturn (E2), Mailpit (A, G1). Migrations applied,
including beta/passkeys.

```bash
cp .env.example .env   # dev secrets; see docs/verification.md
docker compose up -d postgres redis minio livekit coturn
pnpm install
pnpm run db:generate && pnpm run db:migrate

# Mailpit (it is not in compose) + server SMTP pointed at it:
docker run -d --name mailpit -p 8025:8025 -p 1025:1025 axllent/mailpit
# in the server env: SMTP_HOST=localhost SMTP_PORT=1025 SMTP_FROM=incommon <no-reply@example.test>

# server + web (production build, so the service worker works — H3):
pnpm --filter server dev        # :3000
pnpm --filter web build && pnpm --filter web preview   # :3001

pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
# a single scenario / project:
pnpm exec playwright test --config e2e/playwright.config.ts e2e/scenario-b-social.spec.ts --project=chromium
pnpm exec playwright test --config e2e/playwright.config.ts e2e/visual-audit.spec.ts --project=chromium
```

### Test environment variables

| Variable | What for |
| --- | --- |
| `E2E_BASE_URL` | Web address (default `http://localhost:3001`) |
| `MAILPIT_URL` | A, G1 — e.g. `http://localhost:8025`; without it tests skip with a reason |
| `E2E_INVITE_CODE` | A — a `BETA-XXXXX-XXXXX` code with a free use; alternatively the admin creates the code (below) |
| `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` | A (code creation), F — admin account; the verified email must be in the server's `ADMIN_EMAILS`; first-run registration also needs Mailpit. The helper signs in, and on first run registers (before enabling `BETA_INVITE_ONLY` or with a multi-use `E2E_INVITE_CODE`) |
| `E2E_LIVEKIT=1` | E2 — set only when the server has `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`; otherwise skip with a reason |

A skip occurs exclusively with a concrete env/project reason (no Mailpit,
no admin/code seed, no LiveKit, fake media outside Chromium, passkey
outside the `chromium` project, no SW in the dev build).

## Static verification (done)

- `tsc --noEmit -p e2e/tsconfig.json` (TypeScript from the repo) — **0 errors**,
  covers old and new specs.
- `playwright test --config e2e/playwright.config.ts --list` — discovers
  **204 tests in 12 files** (the visual audit counts ×4 projects, really
  runs only on `chromium`), config and specs load without errors.
- TOTP from the helper checked against the RFC 6238 vector (SHA-1, t=59 s →
  `287082`) — matches.
- **No scenario was run** — no services and browsers.

## Limitations and risky selectors

- **Chat messages** have no role/testid: `messageRow()` goes by
  the exact `<p>` text and the nearest ancestor with a "React" button.
  Changing the thread DOM structure may break this; ultimately it is worth adding
  `data-testid="message"` in `message-thread.tsx` (outside this task's scope).
- **Invitation row in admin** (A, code creation): the code is parsed with a
  regex from the row containing a unique label — the Beta tab list structure
  was not verified live.
- **Screen sharing** (E) assumes headless Chromium with
  `--auto-select-desktop-capture-source` will not show a picker; if it does,
  the "Stop sharing" assertion will be the failure signal.
- **Appeal acceptance does not restore the post** (checked in
  `packages/api/src/routers/admin.ts`: `reviewAppeal` only removes the
  suspension). F therefore does a separate Unhide step in the Posts tab — this is
  product behavior, not a test workaround.
- **Account deletion** (G4) ends at the grace period + cancellation;
  permanent deletion after 30 days is done by the worker and cannot be observed
  in E2E.
- **PWA prompt** (H4) is on a mocked SW — the real flow requires
  two consecutive deploys; the mock covers the prompt UI and the "Later" action.
- **Registration** assumes `requireEmailVerification: false` (as in
  `packages/auth`): the account works immediately, email verification is a separate
  step in settings (A).
- Scenarios create real accounts/posts/messages on the target database —
  run only on a test environment, not production.
