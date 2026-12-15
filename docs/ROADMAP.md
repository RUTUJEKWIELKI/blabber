# incommon roadmap

Detailed state: `docs/IMPLEMENTATION_STATUS.md`.

## Done in code (not verified e2e)
Stages 1–7: chat reliability (scheduler/jobs/Redis/QR/comments/GIF/
stickers/private attachments/push), compose+LiveKit infra, community
(friends/Stories 2.0/Profile 3.0/editor), unique features (Daily Question,
Common Ground 2.0, Projects, Time Capsule, Quiet Mode, Ask Me), account
(email/OAuth/2FA/multi-account/privacy), /admin panel, Design v3.

## Next steps (order)
1. **Production verification (Stage 8)**: docker compose, migrations on a clean
   database (`scripts/verify-migrations.sh`), Playwright E2E, WebRTC/LiveKit
   between browsers, multi-instance with Redis. Instructions:
   `docs/verification.md`.
2. Passkeys (`@better-auth/passkey`), filtering hidden posts in feeds,
   a time capsule opening job, Stories countdown notifications,
   post soft-delete for full undo.
3. E2EE as a separate security project (`docs/e2ee-plan.md`) — no
   declaration before deployment and audit.
4. Scaling: SQL aggregates for admin, S3 object GC, pinning compose
   image versions, Redis password.

## Beta (2026-12-14) — done in code
Backlog (passkeys, admin-hidden everywhere, soft-delete, capsule
and countdown scheduler, S3 GC, admin SQL, Docker pins + Redis auth, migration baseline),
GitHub Actions CI, audit + performance (entry 1347→296 kB), Notification/
Search/Media Center, personalization, Common Goals/Polls/Map/Journal/
Challenges/Rewind, beta invitations/waitlist/feedback/changelog/help/tour/
status/backup. Statuses: docs/IMPLEMENTATION_STATUS.md.
Next step: the first CI run on GitHub, migrations on a clean database,
E2E and Lighthouse in a live environment — only then a closed beta.

## Beta RC1
Stabilization and local verification completed in code (`docs/RC1_REPORT.md`).
Next step: `pnpm verify:all` with Docker, migrations from an empty database,
E2E scenarios A–H, backup+restore, staging HTTPS. Then RC2 (visual/
performance fixes from a live render) and Beta 1.0 for 10–20 testers.
