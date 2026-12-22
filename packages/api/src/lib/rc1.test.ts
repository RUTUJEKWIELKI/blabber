import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";

import { sendMail } from "@blabber/auth";

import {
  claimInviteForSignup,
  expireBetaInvites,
  finalizeInviteReservation,
  releaseInviteReservation,
} from "./beta";
import { enqueueEmail, parseEmailJobPayload, runEmailJob, scrubEmailPayload } from "./email";
import { searchGifs } from "./gif";
import { createSharedRateLimiter, rateLimitRedisKey } from "./rate-limit";
import { CircuitBreaker, resetBreakers, withTimeout } from "./resilience";
import {
  buildUploadKey,
  checkS3Health,
  extractUploadKey,
  isPrivateUploadKey,
  isSafeUploadKey,
  type S3Config,
} from "./s3";
import { runJobsOnce, runPushSend } from "./worker";

// RC1 backend hardening tests. Fakes and a loopback-only SMTP stub, no external services.
// Run with the package test command (tsx --test "src/**/*.test.ts").

const now = new Date("2026-12-17T12:00:00Z");
const silent = () => undefined;

/* ------------------------------------------------------------------ */
/* 1. Invite claim race                                                */
/* ------------------------------------------------------------------ */

function fakeBetaDb() {
  const invite: any = {
    id: "inv1",
    code: "BETA-AAAAA-BBBBB",
    label: null,
    maxUses: 1,
    usedCount: 0,
    expiresAt: null,
    revokedAt: null,
    expiredAt: null,
    createdAt: now,
  };
  const reservations: any[] = [];
  const redemptions: any[] = [];
  const waitlist: any[] = [{ email: "ola@example.com", status: "invited", inviteCode: invite.code }];
  let seq = 0;
  const db: any = {
    invite,
    reservations,
    redemptions,
    waitlist,
    betaInvite: {
      findUnique: async ({ where }: any) => (where.code === invite.code ? { ...invite } : null),
      findMany: async () => [{ ...invite }],
      // Atomic conditional claim, mirroring Postgres row-lock semantics:
      // the check and the increment happen in one synchronous step.
      updateMany: async ({ where, data }: any) => {
        if (data.usedCount?.increment) {
          const expired = invite.expiresAt && invite.expiresAt <= now;
          if (invite.usedCount >= where.usedCount.lt || invite.revokedAt || expired) {
            return { count: 0 };
          }
          invite.usedCount += 1;
          return { count: 1 };
        }
        if (data.usedCount?.decrement) {
          if (invite.usedCount <= 0) return { count: 0 };
          invite.usedCount -= 1;
          return { count: 1 };
        }
        if (data.expiredAt) {
          if (invite.expiredAt) return { count: 0 };
          invite.expiredAt = data.expiredAt;
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
    betaInviteReservation: {
      findFirst: async ({ where }: any) =>
        reservations.find(
          (r) => r.email === where.email && r.status === "claimed" && r.expiresAt > where.expiresAt.gt,
        ) ?? null,
      findUnique: async ({ where }: any) => reservations.find((r) => r.id === where.id) ?? null,
      findMany: async ({ where }: any) =>
        reservations.filter((r) => r.status === where.status && r.expiresAt <= where.expiresAt.lte),
      create: async ({ data }: any) => {
        if (reservations.some((r) => r.email === data.email && r.status === "claimed")) {
          throw new Error("unique claimed per email");
        }
        const row = { id: `res${++seq}`, createdAt: now, userId: null, resolvedAt: null, ...data };
        reservations.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const row = reservations.find((r) => r.id === where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        if (where.expiresAt?.gt && row.expiresAt <= where.expiresAt.gt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    betaInviteRedemption: {
      findUnique: async ({ where }: any) => redemptions.find((r) => r.userId === where.userId) ?? null,
      create: async ({ data }: any) => {
        if (redemptions.some((r) => r.userId === data.userId)) throw new Error("unique");
        redemptions.push(data);
        return data;
      },
    },
    badge: { upsert: async () => ({ id: "badge1" }) },
    userBadge: { upsert: async ({ create }: any) => create },
    betaWaitlist: {
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of waitlist) {
          const matches =
            (where.email === undefined || row.email === where.email) &&
            (where.inviteCode === undefined || row.inviteCode === where.inviteCode) &&
            (where.status === undefined || row.status === where.status);
          if (matches) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      },
    },
  };
  return db;
}

test("two signups racing for the last invite use: exactly one claims", async () => {
  const db = fakeBetaDb();
  const [a, b] = await Promise.all([
    claimInviteForSignup(db, { code: db.invite.code, email: "a@example.com" }, now),
    claimInviteForSignup(db, { code: db.invite.code, email: "b@example.com" }, now),
  ]);
  const winners = [a, b].filter((r) => r.ok);
  const losers = [a, b].filter((r) => !r.ok);
  assert.equal(winners.length, 1);
  assert.deepEqual(losers[0], { ok: false, state: "exhausted" });
  assert.equal(db.invite.usedCount, 1);
  assert.equal(db.reservations.filter((r: any) => r.status === "claimed").length, 1);

  // Winner finalizes after account creation: no second use consumed.
  const winnerEmail = db.reservations[0].email;
  const finalized = await finalizeInviteReservation(db, { email: winnerEmail, userId: "u1" }, now);
  assert.deepEqual(finalized, { ok: true, alreadyRedeemed: false });
  assert.equal(db.invite.usedCount, 1);
  assert.equal(db.redemptions.length, 1);
});

test("claim reuse, release returns the use, double-release is a no-op", async () => {
  const db = fakeBetaDb();
  const first = await claimInviteForSignup(db, { code: db.invite.code, email: "a@example.com" }, now);
  assert.equal(first.ok, true);
  const again = await claimInviteForSignup(db, { code: db.invite.code, email: "a@example.com" }, now);
  assert.equal(again.ok && again.reused, true);
  assert.equal(db.invite.usedCount, 1);

  if (!first.ok) throw new Error("unreachable");
  assert.equal(await releaseInviteReservation(db, first.reservationId, now), true);
  assert.equal(db.invite.usedCount, 0);
  assert.equal(await releaseInviteReservation(db, first.reservationId, now), false);
  assert.equal(db.invite.usedCount, 0);

  // The freed use can be claimed by someone else.
  const next = await claimInviteForSignup(db, { code: db.invite.code, email: "c@example.com" }, now);
  assert.equal(next.ok, true);
});

test("expire sweep: stale reservations, expired invites, waitlist reset", async () => {
  const db = fakeBetaDb();
  const claim = await claimInviteForSignup(db, { code: db.invite.code, email: "a@example.com" }, now);
  assert.equal(claim.ok, true);
  // Invite itself expires while the reservation is abandoned.
  db.invite.expiresAt = new Date(now.getTime() + 60_000);
  const later = new Date(now.getTime() + 20 * 60_000); // past reservation TTL too
  const result = await expireBetaInvites(db, later);
  assert.deepEqual(result, { reservationsExpired: 1, invitesExpired: 1, waitlistReset: 1 });
  assert.equal(db.invite.usedCount, 0); // use returned
  assert.ok(db.invite.expiredAt);
  // Idempotent second sweep.
  assert.deepEqual(await expireBetaInvites(db, later), {
    reservationsExpired: 0,
    invitesExpired: 0,
    waitlistReset: 0,
  });

  // Unused expired waitlist invite goes back to waiting, code cleared.
  const db2 = fakeBetaDb();
  db2.invite.expiresAt = new Date(now.getTime() - 1000);
  const result2 = await expireBetaInvites(db2, now);
  assert.equal(result2.waitlistReset, 1);
  assert.equal(db2.waitlist[0].status, "waiting");
  assert.equal(db2.waitlist[0].inviteCode, null);
});

/* ------------------------------------------------------------------ */
/* 2. Shared rate limiting                                             */
/* ------------------------------------------------------------------ */

test("redis rate limit is shared across instances and hashes keys", async () => {
  const counts = new Map<string, number>();
  const seenKeys: string[] = [];
  const fakeRedis = {
    eval: async (_script: string, _n: number, key: string | number) => {
      key = String(key);
      seenKeys.push(key);
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
  };
  const a = createSharedRateLimiter({ name: "t", limit: 2, windowMs: 60_000, redis: fakeRedis });
  const b = createSharedRateLimiter({ name: "t", limit: 2, windowMs: 60_000, redis: fakeRedis });
  assert.equal(await a.allow("ola@example.com"), true);
  assert.equal(await b.allow("ola@example.com"), true);
  assert.equal(await a.allow("ola@example.com"), false); // shared budget spent
  assert.equal(a.backend(), "redis");
  assert.ok(seenKeys.every((k) => !k.includes("ola@example.com")));
  assert.equal(seenKeys[0], rateLimitRedisKey("t", "ola@example.com"));
});

test("redis outage/timeout falls back to memory, never throws", async () => {
  const down = createSharedRateLimiter({
    name: "down",
    limit: 1,
    windowMs: 60_000,
    redis: { eval: async () => { throw new Error("ECONNREFUSED"); } },
  });
  assert.equal(await down.allow("k"), true);
  assert.equal(await down.allow("k"), false);
  assert.equal(down.backend(), "memory");

  const slow = createSharedRateLimiter({
    name: "slow",
    limit: 5,
    windowMs: 60_000,
    timeoutMs: 20,
    redis: { eval: () => new Promise(() => undefined) },
  });
  assert.equal(await slow.allow("k"), true);
  assert.equal(slow.backend(), "memory");
});

/* ------------------------------------------------------------------ */
/* 3+6. Email queue                                                    */
/* ------------------------------------------------------------------ */

test("SMTP never sends credentials to a plaintext-only relay", { timeout: 5000 }, async (t) => {
  const commands: string[] = [];
  const stub = createServer((client) => {
    client.write("220 test.local ready\r\n");
    client.on("data", (chunk) => {
      const command = chunk.toString().trim();
      commands.push(command);
      client.write(command.startsWith("EHLO ") ? "250 test.local\r\n" : "500 unexpected\r\n");
    });
  });
  t.after(() => { stub.close(); });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  const address = stub.address();
  assert.ok(address && typeof address !== "string");
  await assert.rejects(sendMail({
    host: "127.0.0.1", port: address.port, from: "sender@example.test", secure: false,
    user: "fixture", pass: "fixture",
  }, { to: "user@example.test", subject: "Reset", text: "not-sent" }), /requires TLS/);
  assert.deepEqual(commands, ["EHLO incommon"]);
});

test("email job payload parsing, scrubbing and delivery outcomes", async () => {
  resetBreakers();
  assert.equal(parseEmailJobPayload({ to: "nope", subject: "s", text: "t" }), null);
  assert.deepEqual(scrubEmailPayload({ to: "a@b.co", subject: "s", text: "secret link", kind: "auth-reset" }), {
    kind: "auth-reset",
    scrubbed: true,
  });

  const jobs: any[] = [];
  const db = { job: { create: async ({ data }: any) => (jobs.push(data), data), upsert: async ({ create }: any) => (jobs.push(create), create) } };
  await enqueueEmail(db, { to: "a@b.co", subject: "s", text: "t", kind: "auth-verify" });
  assert.equal(jobs[0].type, "email");
  assert.equal(jobs[0].maxAttempts, 5);

  const env = { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" };
  const sent: any[] = [];
  assert.deepEqual(
    await runEmailJob(jobs[0].payload, { env, send: async (_c, mail) => void sent.push(mail) }),
    { sent: true, skipped: false },
  );
  assert.equal(sent.length, 1);

  resetBreakers();
  await assert.rejects(
    runEmailJob(jobs[0].payload, { env, send: async () => { throw new Error("SMTP 451"); } }),
    /SMTP 451/,
  );
  // Unconfigured SMTP: terminal skip, no credentials logged, never claimed sent.
  const logs: string[] = [];
  assert.deepEqual(await runEmailJob(jobs[0].payload, { env: {}, log: (m) => logs.push(m) }), {
    sent: false,
    skipped: true,
  });
  await runEmailJob(
    { kind: "auth-reset", to: "reset@example.test", subject: "Recovery", text: "reset-sentinel" },
    { env: { NODE_ENV: "production" }, log: (m) => logs.push(m) },
  );
  assert.equal(logs.length, 2);
  for (const log of logs) {
    assert.match(log, /SMTP not configured/);
    assert.doesNotMatch(log, /a@b\.co|reset@example\.test|Recovery|reset-sentinel/);
  }
});

/* ------------------------------------------------------------------ */
/* 4. S3 health + private prefix                                       */
/* ------------------------------------------------------------------ */

const s3Config: S3Config = {
  bucket: "assets",
  endpoint: "http://localhost:9000",
  region: "us-east-1",
  accessKeyId: "ak",
  secretAccessKey: "sk",
  maxBytes: 8 * 1024 * 1024,
  uploadsEnabled: false,
};

test("chat uploads use the private prefix; safe-key rules cover both", () => {
  const key = buildUploadKey("u1", "jpg", "11111111-2222-3333-4444-555555555555", "chat");
  assert.equal(key, "private/uploads/u1/11111111-2222-3333-4444-555555555555.jpg");
  assert.equal(isPrivateUploadKey(key), true);
  assert.equal(isSafeUploadKey(key), true);
  assert.equal(isSafeUploadKey("uploads/u1/a.jpg"), true);
  assert.equal(isSafeUploadKey("private/other/u1/a.jpg"), false);
  assert.equal(extractUploadKey(`https://cdn.example.com/${key}`), key);
});

test("s3 doctor: head+presign ok, write probe detects public private prefix", async () => {
  resetBreakers();
  const commands: string[] = [];
  const send = async (_client: unknown, command: any) => {
    commands.push(command.constructor.name);
    return {};
  };
  const sign = async () => "https://cdn.example.com/private/healthcheck/x.txt?X-Amz-Signature=abc";
  const base = { config: s3Config, send: send as never, sign: sign as never, client: {} as never };

  const readOnly = await checkS3Health({ ...base, write: false });
  assert.equal(readOnly.status, "ok");
  assert.equal(readOnly.headBucket, "ok");
  assert.equal(readOnly.presign, "ok");
  assert.equal(readOnly.writeTest, "skipped");
  assert.deepEqual(commands, ["HeadBucketCommand"]);

  commands.length = 0;
  const exposed = await checkS3Health({
    ...base,
    write: true,
    fetchFn: (async () => new Response(null, { status: 200 })) as typeof fetch,
  });
  assert.equal(exposed.writeTest, "ok");
  assert.equal(exposed.privatePrefix, "exposed");
  assert.equal(exposed.status, "error");
  assert.equal(exposed.errorCode, "PRIVATE_PREFIX_PUBLIC_READ");
  assert.deepEqual(commands, ["HeadBucketCommand", "PutObjectCommand", "DeleteObjectCommand"]);

  const priv = await checkS3Health({
    ...base,
    write: true,
    fetchFn: (async () => new Response(null, { status: 403 })) as typeof fetch,
  });
  assert.equal(priv.privatePrefix, "private");
  assert.equal(priv.status, "ok");

  const unconfigured = await checkS3Health({
    config: { ...s3Config, endpoint: undefined, accessKeyId: undefined, secretAccessKey: undefined },
  });
  assert.equal(unconfigured.status, "not_configured");
});

/* ------------------------------------------------------------------ */
/* 5. Breaker / timeout / degradation                                  */
/* ------------------------------------------------------------------ */

test("circuit breaker opens, fails fast, half-open trial closes it", async () => {
  let at = 0;
  const breaker = new CircuitBreaker("t", { failureThreshold: 2, resetMs: 1000, now: () => at });
  const fail = async () => { throw new Error("down"); };
  await assert.rejects(breaker.run(fail));
  await assert.rejects(breaker.run(fail));
  assert.equal(breaker.state(), "open");
  await assert.rejects(breaker.run(async () => "ok"), /circuit open/);
  at = 1001;
  assert.equal(breaker.state(), "half-open");
  assert.equal(await breaker.run(async () => "ok"), "ok");
  assert.equal(breaker.state(), "closed");
});

test("withTimeout bounds a hanging call; gif search degrades to empty", async () => {
  await assert.rejects(withTimeout(new Promise(() => undefined), 20, "hang"), /timed out/);
  resetBreakers();
  const degraded = await searchGifs("cat", {
    config: { provider: "tenor", apiKey: "k" },
    fetchFn: (async () => { throw new Error("ECONNRESET"); }) as typeof fetch,
  });
  assert.deepEqual(degraded, { configured: true, provider: "tenor", items: [], degraded: true });
});

/* ------------------------------------------------------------------ */
/* 6. Push targeted retry                                              */
/* ------------------------------------------------------------------ */

test("push partial failure re-queues only failed subscriptions, capped", async () => {
  const subscriptions = [
    { id: "s1", userId: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/1", p256dh: "a", auth: "b" },
    { id: "s2", userId: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/2", p256dh: "a", auth: "b" },
    { id: "s3", userId: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/3", p256dh: "a", auth: "b" },
  ];
  const jobs: any[] = [];
  const db: any = {
    pushSubscription: {
      findMany: async ({ where }: any) =>
        subscriptions.filter((s) => !where.id || where.id.in.includes(s.id)),
      delete: async ({ where }: any) => {
        const i = subscriptions.findIndex((s) => s.id === where.id);
        if (i >= 0) subscriptions.splice(i, 1);
      },
    },
    job: { create: async ({ data }: any) => (jobs.push(data), data) },
  };
  const send = async (sub: any) => {
    if (sub.endpoint.endsWith("/2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
    if (sub.endpoint.endsWith("/3")) throw Object.assign(new Error("busy"), { statusCode: 503 });
    return {};
  };
  const config = { publicKey: "p", privateKey: "q", subject: "mailto:a@b.co" };
  const result = await runPushSend(db, { userIds: ["u1"], title: "t", body: "b" }, silent, {
    config,
    send: send as never,
    now,
  });
  assert.deepEqual(result, { sent: 1, gone: 1, failed: 1, retryQueued: true });
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].payload.subscriptionIds, ["s3"]);
  assert.equal(jobs[0].payload.pushAttempt, 2);
  assert.ok(jobs[0].runAt.getTime() > now.getTime());

  // At the attempt cap nothing is re-queued.
  const capped = await runPushSend(
    db,
    { userIds: ["u1"], subscriptionIds: ["s3"], pushAttempt: 5, title: "t", body: "b" },
    silent,
    { config, send: send as never, now },
  );
  assert.equal(capped.retryQueued, false);
  assert.equal(jobs.length, 1);
});

/* ------------------------------------------------------------------ */
/* 7. Job claim race, lease fencing, email scrub on finish             */
/* ------------------------------------------------------------------ */

function fakeJobDb(jobs: any[]) {
  return {
    job: {
      findMany: async () =>
        jobs
          .filter((j) => j.status === "pending" || j.status === "running")
          .map((j) => ({ ...j })),
      updateMany: async ({ where, data }: any) => {
        const job = jobs.find((j) => j.id === where.id);
        if (!job) return { count: 0 };
        if (where.status === "running") {
          // Fenced completion write.
          if (job.status !== "running" || job.lockedBy !== where.lockedBy) return { count: 0 };
          Object.assign(job, data);
          return { count: 1 };
        }
        // Claim: synchronous check+set = atomic, like the DB row lock.
        const claimable =
          job.status === "pending" ||
          (job.status === "running" && (!job.lockedAt || job.lockedAt <= new Date(now.getTime() - 300_000)));
        if (!claimable) return { count: 0 };
        Object.assign(job, data, { attempts: job.attempts + (data.attempts ? 1 : 0) });
        return { count: 1 };
      },
      create: async ({ data }: any) => (jobs.push({ id: `j${jobs.length + 1}`, status: "pending", attempts: 0, ...data }), data),
      upsert: async ({ create }: any) => create,
    },
  };
}

test("two worker instances racing one job: handler runs exactly once", async () => {
  const jobs: any[] = [
    { id: "j1", type: "cleanup-expired", payload: {}, status: "pending", attempts: 0, maxAttempts: 5, runAt: now, lockedAt: null, lockedBy: null },
  ];
  let handled = 0;
  const deps = {
    handlers: {
      "cleanup-expired": async () => {
        handled += 1;
        await new Promise((r) => setTimeout(r, 20));
      },
    },
  };
  const [a, b] = await Promise.all([
    runJobsOnce(fakeJobDb(jobs), { workerId: "w-a", now, log: silent, deps }),
    runJobsOnce(fakeJobDb(jobs), { workerId: "w-b", now, log: silent, deps }),
  ]);
  assert.equal(handled, 1);
  assert.equal(a.claimed + b.claimed, 1);
  assert.equal(jobs[0].status, "done");
});

test("lost lease cannot overwrite the new owner; email payload scrubbed", async () => {
  const jobs: any[] = [
    {
      id: "j1",
      type: "email",
      payload: { to: "a@b.co", subject: "s", text: "reset link secret", kind: "auth-reset" },
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: now,
      lockedAt: null,
      lockedBy: null,
    },
  ];
  const deps = {
    handlers: {
      email: async () => {
        jobs[0].lockedBy = "other-worker"; // lease stolen mid-flight
      },
    },
  };
  const result = await runJobsOnce(fakeJobDb(jobs), { workerId: "w-a", now, log: silent, deps });
  assert.equal(result.leaseLost, 1);
  assert.equal(result.done, 0);
  assert.equal(jobs[0].status, "running"); // untouched by the loser

  // Normal completion scrubs the payload.
  jobs[0].status = "pending";
  jobs[0].lockedBy = null;
  jobs[0].lockedAt = null;
  const ok = await runJobsOnce(fakeJobDb(jobs), {
    workerId: "w-a",
    now,
    log: silent,
    deps: { emailSend: async () => undefined, emailEnv: { SMTP_HOST: "h", SMTP_FROM: "f@x.co" } },
  });
  assert.equal(ok.done, 1);
  assert.deepEqual(jobs[0].payload, { kind: "auth-reset", scrubbed: true });
});
