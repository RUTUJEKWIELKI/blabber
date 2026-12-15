# RC1 backend hardening (2026-12-17)

Scope: `packages/api`, `apps/server`, `packages/auth`,
`packages/db/prisma`. No changes to the web UI. None of this was
verified on a live Postgres/Redis/S3/SMTP — the evidence is unit
tests on mocks (`packages/api/src/lib/rc1.test.ts` + existing ones).

## Migration (additive, NOT applied)

`20261217010000_rc1_backend`:

- `beta_invite.expiredAt` + index `(expiresAt, expiredAt)`,
- `beta_invite_reservation` table (FK to `beta_invite`, indexes,
  **partial unique index** "one active claim per email",
  which Prisma cannot express — `migrate deploy` is required,
  `db:push` alone will not create this index).

Before enabling: `pnpm install`, `db:generate`, migrations (including
all earlier unapplied ones). Without the migration, invite-only mode is
**fail-closed**: the claim will not succeed and registration is rejected
(instead of letting people in without an invitation); open mode works without the badge.

## 1. Atomic invitation consumption

Better Auth creates the account in its own flow, so the claim and account
creation cannot share one transaction. Instead:

1. `prepareBetaSignup` **atomically claims** one use
   (conditional `updateMany`: `usedCount < maxUses`, not revoked,
   not expired) and saves a reservation (TTL 15 min) — in a DB transaction.
2. The `onUserCreateBefore` hook only lets in emails with a live reservation
   (also blocks a first OAuth sign-in; existing accounts unchanged).
3. `onUserCreated` finalizes the reservation into a redemption (without a second
   claim; badge + waitlist `joined` as before).
4. A registration error (HTTP ≥ 400 / exception) releases the reservation immediately;
   an abandoned one is expired by the scheduler (job `beta-expire`, 10 min bucket),
   returning the use. Resubmitting the same form reuses the
   claim. Two races for the last spot: one wins, the other gets
   `403 BETA_INVITE_REQUIRED` **before** account creation.
5. `redeemInvite` (existing account): claim + redemption in a transaction.
6. The sweep also expires invitations past `expiresAt` (`expiredAt`);
   waitlist entries invited with an unused, expired code return
   to `waiting` with the code cleared (the admin can invite again).

## 2. Shared rate limits (Redis)

`lib/rate-limit.ts`: with `REDIS_URL`, the beta limits (waitlist/feedback/
client-error/invite-check) and upload limits are counted in Redis with one
atomic Lua operation (`INCR`+`PEXPIRE`), keys hashed with SHA-256
(no emails/codes in the keyspace). 250 ms timeout + circuit breaker;
a Redis failure = fallback to the in-memory window per instance, the request
never fails. Without `REDIS_URL`, behavior as before (per instance).

## 3. Email queue

Job type `email` on the existing queue (retry: backoff 30 s→30 min,
max 5 attempts, `failed` status visible in the doctor). Through the queue go:
verification/password reset (`enqueueMail` hook in `@blabber/auth`),
new device alert, waitlist invitation. When writing to the
queue fails (e.g. missing migration), the sender sends directly — an
auth email never silently disappears. No SMTP = terminal
skip with the link logged (as before), no retry. The job payload (reset
links!) is **cleared** after delivery/exhausting attempts;
dedupe keys do not contain tokens. In the admin response, `emailed`
means "sent or queued", `emailQueued` distinguishes.

## 4. S3 bucket check + private attachments

- `checkS3Health` (`lib/s3.ts`): signed `HeadBucket` (proof of
  endpoint+keys+bucket, not an anonymous HEAD), presign test
  (local, the URL must carry a signature), optional write-probe
  PUT/DELETE `private/healthcheck/<uuid>.txt` **only** with
  `S3_HEALTHCHECK_WRITE=true`, always cleans up after itself; with write
  it also checks an anonymous HEAD of a `private/` object — 200 means
  `PRIVATE_PREFIX_PUBLIC_READ` (configuration error).
- Result: the `admin.doctor` admin procedure (+ `/health` storage uses the
  signed probe, 30 s cache, no write).
- Chat attachments get `private/uploads/...` keys (the bucket policy
  is to deny anonymous reads for `private/*`, post/avatar
  media stay public). Reading only via presigned GET 1 h;
  the `publicUrl` returned for chat must not be saved/shared.
  Old attachments under `uploads/` require an operator-side policy/object
  migration — the code does not touch them.

Example policy (adapt to the provider): public `GetObject`
only for `uploads/*`, no public access to `private/*`.

## 5. Service failures: timeouts + circuit breaker

`lib/resilience.ts` (`withTimeout`, `fetchWithTimeout`,
`CircuitBreaker`, `retryWithBackoff`; breaker registry visible
in `admin.doctor`). Applied: Redis (rate-limit + pub/sub:
`enableOfflineQueue:false`, 1 s timeouts), SMTP (30 s + breaker),
S3 (10 s + breaker: delete/list/head), LiveKit probe (timeout +
breaker), Tenor/Giphy (5 s + breaker → empty results `degraded:true`
instead of 502), LibreTranslate (10 s + breaker → `translated:null,
degraded:true` instead of 502), DNS on domain verification (5 s).
Degradation concerns the optional feature, not the whole request.

## 6. Notification retries

Push: a partial failure does not disappear and does not duplicate — failed
subscriptions come back as a new `push-send` job only to them
(backoff, max 5 attempts; 404/410 delete the subscription as before).
Email: item 3. In-app notifications are a DB write (no sending).

## 7. Scheduler, shutdown, DB loss

- Job claim: one conditional `updateMany` (pending-due or running
  with an old/missing lease); heartbeat renews the lease during the
  handler; completion/failure writes are **fenced** on `lockedBy`
  (a worker that lost its lease will not overwrite the new owner's result).
  Restart = `running` jobs taken over after lease expiry (5 min),
  without double execution with two instances.
- The tick isolates steps: one sweep's failure does not block the queue.
- Graceful shutdown SIGTERM/SIGINT: stop accepting
  (`fastify.close`), close SSE streams, finish the active
  tick within the `SHUTDOWN_TIMEOUT_MS` budget (default 20 s), close
  Redis (bus + rate-limit) and DB; a second signal forces exit.
- `/health`: DB unavailable = `503` + `code:"DB_UNAVAILABLE"` +
  `Retry-After: 10`; the DB probe has one retry on a transient blip.
  A degraded optional service = `200`, `status:"degraded"`.

## Limitations / to verify live

- No live Postgres/Redis/S3/SMTP/LiveKit in the author's environment:
  transactions, the partial index, rate-limit Lua, HeadBucket and the
  `private/*` policy require a smoke test on real infrastructure.
- The invitation claim binds `maxUses` from the row read before the
  claim (Prisma does not compare two columns); lowering `maxUses`
  during a race may allow one use above the new limit.
- The rate-limit fallback on Redis failure counts per instance and may
  temporarily allow more than the global limit (deliberate degradation).
- Push retry without dedupe: a failure to write the retry job falls back to retrying
  the whole job (possible duplicates, nothing is lost).
- The email payload with a reset link sits in the `job` table until
  delivery/exhausting attempts (then cleared) — DB access =
  access to active links; account for this in the backup policy.
