# Implementation status — stages 1–8 (after commit 544f5ed)

Legend: ✅ verified end-to-end · 🟡 code, not verified live ·
🟠 partial · 🔵 requires external configuration · 🔴 not implemented.

**Nothing has the ✅ status**: the execution environment has no Docker, Postgres,
Redis, LiveKit or bucket, and the Prisma engine does not download (ECONNRESET).
The evidence below is unit/integration tests on mocks, the build and an i18n
audit. E2E verification: `docs/verification.md`.

Verification performed 2026-12-14: vitest web **143/143**, node:test API
**136/136**, `vite build` OK, `scripts/check-i18n.mjs` clean,
docker-compose.yml parses (8 services). Dictionaries: ~2000 keys × 6 languages.

## Stage 1 — finishing chat
| Feature | Status | Evidence / limitation |
|---|---|---|
| Message and publication scheduler | 🟡 | 15 s worker, atomic claim, jobs/worker tests |
| Cleanup of expired items + S3 GC | 🟡 | only uploads/ keys without references; live bucket not verified |
| Redis Pub/Sub | 🟡🔵 | ioredis, REDIS_URL; in-memory fallback; live Redis not verified |
| Job queue with retry | 🟡 | Job table, backoff, tests |
| Invitation QR | 🟡 | qrcode dependency, UI next to the link; scan not verified |
| Channel comments | 🟡 | model+API+UI+SSE |
| GIF search | 🔵 | Tenor/Giphy via an env key; without a key no button |
| Custom sticker sets | 🟡 | CRUD+upload+installation by link |
| Private attachments | 🟡 | mediaKey + presigned GET 1 h; full privacy requires a private bucket |
| Sync between devices | 🟡 | SSE delivered/read/edited/deleted + resync |
| Web Push | 🔵 | VAPID env, SW handler, job; without keys configured:false |
| Reconnect + dedup + optimistic + statuses + retry | 🟡 | backoff+jitter, idempotent clientMessageId, client tests |
| History virtualization | 🟡 | windowing >40 groups |

## Stage 2 — infrastructure
| Feature | Status | Evidence / limitation |
|---|---|---|
| Docker Compose (PG/Redis/MinIO/coturn/LiveKit) | 🟡 | YAML validated, not booted (no Docker) |
| Group audio/video, Live Rooms media, broadcasts, screen in a group | 🟡🔵 | livekit-client UI + JWT token tests 9/9; SFU not verified |
| Device selection, quality, indicator, noise reduction | 🟡 | enumerateDevices/constraints in the UI |
| Waiting room and participant control | 🟡 | waiting/approve/role; speaker promotion after rejoin |
| Short-lived TURN credentials | 🟡 | coturn REST HMAC, vector tests |
| Production configuration | 🟡 | docs/production.md, to be confirmed on the host |
| E2EE | 🔴 | a separate project, docs/e2ee-plan.md; zero declarations |

## Stage 3 — community
| Feature | Status | Evidence / limitation |
|---|---|---|
| Friends, close friends, lists, anniversaries, birthdays, memories | 🟡 | social.* API+UI /friends, tests 19/19 |
| Friends-only posts | 🟡 | visibility enforced in feeds, extras and embeds |
| Stories 2.0 (editor, polls/quizzes/questions, countdown, DM reactions, highlights, archive, close friends, co-created, video, audiences) | 🟡 | canvas editor, audience server-side; countdown without a notification |
| Profile 3.0 (layout, About, music, highlights, theme, guestbook, interests, pronouns, badges, QR, view as someone else) | 🟡 | ProfileMeta + UI |
| Domain verification | 🔵 | DNS TXT/metatag with SSRF protection; requires the user's domain |
| Editor (threads, articles, galleries, spoilers, warnings, autosave, reading time, preview, reply/quote policies, closing, pinning replies, diff) | 🟡 | custom markdown-lite renderer, escape tests |
| Post translation | 🔵 | LibreTranslate env; without a key the button is hidden |

## Stage 4 — unique features
| Feature | Status | Evidence / limitation |
|---|---|---|
| Daily Question | 🟡 | answers, archive, suggestions, staff moderation, similar people (scoring tests) |
| Common Ground 2.0 | 🟡 | catalog+24, own interests, explanations, conversation starters, goals, hiding/visibility |
| Common Projects | 🟡 | roles, applications, task board, project chat, files, updates |
| Time Capsule | 🟠 | content sealed in the API until the deadline; lazy opening on read, public media URLs |
| Quiet Mode | 🟡 | statistics/trends/timeline/infinite scroll/schedule/limit |
| Ask Me | 🟡 | anonymous with limits and block-check, moderation, public answers |

## Stage 5 — account
| Feature | Status | Evidence / limitation |
|---|---|---|
| Email verification, password reset | 🔵 | better-auth + custom SMTP client (smoke test on fake SMTP); without SMTP delivery is skipped and the link is not logged |
| OAuth Google/GitHub/Apple | 🔵 | providers only with env keys |
| 2FA TOTP + recovery codes | 🟡 | better-auth plugin, login step in the UI |
| Passkeys | 🔴 | absent in better-auth core 1.7.30; requires @better-auth/passkey |
| Devices, login alerts, multi-account | 🟡 | LoginEvent, multiSession plugin |
| Deactivation, deletion with a 30-day grace | 🟡 | account-delete job + sweep; a deactivated user's posts still in feeds 🟠 |
| Privacy center, field visibility, export with media | 🟡 | enforced in DTOs and embeds |

## Stage 6 — admin
| Feature | Status | Evidence / limitation |
|---|---|---|
| DAU/WAU/MAU/retention dashboard, users, posts, communities | 🟡 | real DB queries, permission tests 16/16 |
| Reports, warnings, suspensions, appeals | 🟡 | suspension enforced in protectedProcedure |
| Roles/permissions, audit log, badges, verification, announcements, questions of the day, flags, maintenance, errors, service status, storage, versions | 🟡 | 40 admin.* procedures |
| Hiding posts by moderation | 🟠 | decision saved, feeds do not filter hidden posts (deletion works) |

## Stage 7 — Design v3
| Feature | Status | Evidence / limitation |
|---|---|---|
| Tokens, typography, onboarding, tablet, bottom navigation, gestures | 🟡 | swipe/onboarding logic tests |
| Command palette Ctrl/Cmd+K, hover card, interactive notifications, skeletons, undo, empty states, SVG illustrations | 🟡 | deletion undo deferred (no soft-delete) |
| WCAG 2.2 AA | 🟠 | focus/targets/aria in code; no live audit, we do not declare AA |

## Stage 8 — verification
| Feature | Status | Evidence / limitation |
|---|---|---|
| Unit/API tests/build/i18n audit | 🟡 | 143/143 + 136/136 + build + audit clean |
| Playwright E2E (auth, post, chat 2 accounts, upload, offline, languages, viewports) | 🟠 | scenarios in e2e/, require compose + @playwright/test |
| Migrations on a clean database, WebRTC 2 browsers, multi-instance, live performance/a11y | 🔴 | scripts/verify-migrations.sh prepared; requires an environment with Docker |

## Migrations to apply (order)
20261213120000_mega_update, 20261214010000_sixty_seven,
20261214160000_banner_url, 20261214210000_chat, 20261215010000_etap1,
20261215020000_live, 20261215030000_admin, 20261215040000_unique,
20261215050000_social, 20261215060000_account.
Before deploying: `pnpm install`, `pnpm run db:generate`, migrations.

## Beta 1+2 — backlog + CI (2026-12-16, docs/beta1-notes.md)
| Feature | Status | Evidence / limitation |
|---|---|---|
| Passkeys (@better-auth/passkey, settings UI + login) | 🔵 | plugin+client+UI; the ceremony requires HTTPS/localhost, not verified live |
| Admin-hidden posts filtered everywhere | 🟡 | post-visibility helper, FK relations PostModeration/ReportReview; feeds/search/RSS/embeds/extras |
| Post soft-delete + trash + 30d purge | 🟡 | deletedAt, trash UI, trash-purge scheduler; purge deletes replies (cascade) |
| Time Capsule scheduler + notification | 🟡 | worker tick + capsule-open job, lazy-open as a safety net; mock tests |
| Stories countdown-end notification | 🟡 | story_interaction.notifiedAt claim, notification+realtime+push |
| S3 GC: 20 reference sources, dry-run | 🟡 | S3_GC_DRY_RUN, uploads/ only, source error = do not delete |
| Admin query optimization | 🟡 | aggregations/pagination in SQL, end of the 500-report cap |
| Docker: image pins, Redis requirepass, silo instead of MinIO | 🟡 | MinIO images removed from Docker Hub (2026); boot not verified (no Docker) |
| Migration audit + baseline + verify-migrations.sh | 🟡 | scripts/audit-migrations.mjs 118/118; the baseline fixes deployment from an empty database |
| GitHub Actions CI (typecheck/tests/build/migrations/e2e) | 🟡 | .github/workflows/ci.yml; the first run on GitHub not verified |

## Beta 3+4 — audit and performance (docs/audit-beta.md, docs/performance.md)
| Feature | Status | Evidence / limitation |
|---|---|---|
| Application audit + fixes (returnTo deep links, dead endpoint, 404 Link, dependencies) | 🟡 | list of fixes in audit-beta.md; API without UI documented |
| Bundle: entry 1347→296 kB, lazy de/es/fr/uk dictionaries, lazy livekit, vendor chunks | 🟡 | vite build numbers in performance.md |
| Chat N+1 (listConversations/unread/catalog) | 🟡 | batch/groupBy, response shapes unchanged, chat tests |
| DB indexes + pg_trgm | 🟡 | migration 20261216040000_perf_indexes, not applied, no EXPLAIN |
| Client-side WebP image compression, React Query staleTime, PostCard memo | 🟡 | compression unit tests |
| Core Web Vitals measurement | 🟡🔵 | PerformanceObserver; reporting only with VITE_WEB_VITALS_ENDPOINT |
| Lighthouse | 🔴 | script prepared, results NOT measured (no browser) |

## Beta 5+6 — everyday and distinguishing features (docs/beta5-6.md)
| Feature | Status | Evidence / limitation |
|---|---|---|
| Notification Center 2.0, Search 2.0, Media Center, Personalization | 🟡 | backend+UI+i18n 185 keys ×6; migration 20261216050000_beta_daily not applied |
| Common Goals/Polls/Map/Journal/Challenges/Rewind | 🟡 | /common, helper tests 13/13; the map is deliberately a list of regions |

## Beta 7 — launch (docs/beta-readiness.md, docs/deployment.md)
| Feature | Status | Evidence / limitation |
|---|---|---|
| Closed beta invitations, waitlist, invite-only, Beta Tester badge | 🟡🔵 | atomic code consumption, tests 8/8; requires migration 20261216070000_beta_launch |
| In-app feedback, changelog, help, tour, service status, PWA update prompt | 🟡 | UI+API, build OK; e2e not verified |
| Backup/restore scripts, rollback plan | 🟡 | scripts/backup.sh, restore.sh; a restore test requires a database |

## Beta verification (2026-12-14)
vitest web **164/164**, API node:test **167/167**, vite build OK,
check-i18n clean, migration audit 118/118. Nothing ✅ — CI on GitHub,
migrations on a live database, passkey ceremony and Lighthouse not verified.
New Beta migrations: 20261213000000_baseline_initial,
20261216040000_perf_indexes, 20261216050000_beta_daily,
20261216070000_beta_launch, 20261216100000_beta1_passkeys_soft_delete
(together with the earlier 10 — all to be applied before the beta).

## Beta RC1 (after b752e33 + 6667809)

Report: `docs/RC1_REPORT.md`. Local verification without GitHub Actions
(`pnpm verify:all`, `beta:check`, test compose with Mailpit), atomic
invitations with reservations, Redis rate limits, email queue, S3 doctor,
circuit breakers, scheduler lease + graceful shutdown, demo seed
(50/500/1020, local/test only), Playwright scenarios A–H (204 tests,
not executed), static visual audit, one-command deployment with Caddy,
admin monitoring, `docs/START-HERE.md`. Tests: web 164/164, API 190/190,
build OK, i18n audit clean. Overall status 🟡 — no e2e verification
on live infrastructure; Lighthouse unmeasured; E2EE 🔴 (a separate project).
