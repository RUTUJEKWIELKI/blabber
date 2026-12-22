import assert from "node:assert/strict";
import { test } from "node:test";

import {
  countObjectReferences,
  deleteUnreferencedObject,
  notifyDueCountdowns,
  openDueCapsules,
  publishDuePosts,
  purgeTrashedPosts,
  runJobsOnce,
} from "./worker";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/worker.test.ts
// Fake in-memory db: only the delegates the tested paths touch.

const now = new Date("2026-12-15T12:00:00Z");
const silent = () => undefined;

function fakeJobDb(jobs: Record<string, unknown>[]) {
  return {
    job: {
      findMany: async () => jobs.filter((job) => job.status === "pending").map((job) => ({ ...job })),
      updateMany: async ({ where, data }: never) => {
        const w = where as { id: string; status?: string; lockedBy?: string };
        const d = data as Record<string, unknown>;
        const job = jobs.find((row) => row.id === w.id);
        if (!job) return { count: 0 };
        // Fenced completion/failure write (RC1 lease).
        if (w.status === "running") {
          if (job.status !== "running" || job.lockedBy !== w.lockedBy) return { count: 0 };
          Object.assign(job, d);
          return { count: 1 };
        }
        // Claim: only a pending (or stale-running) job can be taken.
        if (job.status !== "pending" && job.status !== "running") return { count: 0 };
        if (job.status === "running" && d.status === "running") return { count: 0 };
        Object.assign(job, d, {
          attempts: (job.attempts as number) + (d.attempts ? 1 : 0),
        });
        return { count: 1 };
      },
      update: async ({ where, data }: never) => {
        const job = jobs.find((row) => row.id === (where as { id: string }).id)!;
        Object.assign(job, data);
        return job;
      },
    },
    // cleanup-expired handler delegates
    message: { findMany: async () => [] },
    $transaction: (run: (tx: unknown) => Promise<unknown>) => run({ $queryRaw: async () => [] }),
    note: { deleteMany: async () => ({ count: 0 }) },
  };
}

test("runJobsOnce claims, runs and completes a job", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "j1",
      type: "cleanup-expired",
      payload: {},
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: now,
    },
  ];
  const result = await runJobsOnce(fakeJobDb(jobs), { now, log: silent });
  assert.deepEqual(result, { claimed: 1, done: 1, retried: 0, failed: 0, leaseLost: 0 });
  assert.equal(jobs[0]!.status, "done");
  assert.equal(jobs[0]!.attempts, 1);
});

test("unknown job type retries with backoff, then fails at maxAttempts", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "j1",
      type: "nope",
      payload: {},
      status: "pending",
      attempts: 0,
      maxAttempts: 2,
      runAt: now,
    },
  ];
  const db = fakeJobDb(jobs);
  const first = await runJobsOnce(db, { now, log: silent });
  assert.equal(first.retried, 1);
  assert.equal(jobs[0]!.status, "pending");
  assert.ok((jobs[0]!.runAt as Date).getTime() > now.getTime());
  jobs[0]!.status = "pending";
  const second = await runJobsOnce(db, { now, log: silent });
  assert.equal(second.failed, 1);
  assert.equal(jobs[0]!.status, "failed");
});

test("publishDuePosts claims atomically and only publishes winners", async () => {
  const posts = [
    { id: "p1", authorId: "a1", scheduledAt: new Date("2026-12-15T11:00:00Z") },
    { id: "p2", authorId: "a1", scheduledAt: new Date("2026-12-15T11:00:00Z") },
  ];
  const db = {
    post: {
      findMany: async () => posts,
      // p2 was already claimed by another instance.
      updateMany: async ({ where }: never) => ({
        count: (where as { id: string }).id === "p1" ? 1 : 0,
      }),
    },
    follow: { findMany: async () => [{ followerId: "f1" }] },
  };
  assert.equal(await publishDuePosts(db, now, silent), 1);
});


/* ---- Beta 1: capsules, countdowns, trash purge, S3 GC ---- */

function fakeCapsuleDb() {
  const capsules = [
    {
      id: "c1",
      title: "Do mnie za rok",
      authorId: "a1",
      opensAt: new Date("2026-12-15T11:00:00Z"),
      openedAt: null as Date | null,
      recipients: [{ userId: "a1" }, { userId: "b1" }],
    },
  ];
  const notifications: Record<string, unknown>[] = [];
  const jobs: Record<string, unknown>[] = [];
  const db = {
    timeCapsule: {
      findMany: async () => capsules.filter((c) => !c.openedAt),
      updateMany: async ({ where, data }: never) => {
        const capsule = capsules.find((c) => c.id === (where as { id: string }).id);
        if (!capsule || capsule.openedAt) return { count: 0 };
        Object.assign(capsule, data);
        return { count: 1 };
      },
    },
    capsuleRecipient: { updateMany: async () => ({ count: 2 }) },
    uniqueNotification: {
      create: async ({ data }: never) => {
        notifications.push(data as Record<string, unknown>);
        return data;
      },
    },
    job: {
      create: async ({ data }: never) => {
        jobs.push(data as Record<string, unknown>);
        return data;
      },
      upsert: async ({ create }: never) => {
        jobs.push(create as Record<string, unknown>);
        return create;
      },
    },
  };
  return { db, capsules, notifications, jobs };
}

test("openDueCapsules claims, notifies recipients and queues push", async () => {
  const { db, capsules, notifications, jobs } = fakeCapsuleDb();
  assert.equal(await openDueCapsules(db, now, silent), 1);
  assert.ok(capsules[0]!.openedAt);
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0]!.kind, "capsule_opened");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.type, "push-send");
  // Second tick: already opened, nothing to do (lazy-open shares the claim).
  assert.equal(await openDueCapsules(db, now, silent), 0);
});

test("countdown reminders recheck active audiences at scheduling, delivery and retry", async () => {
  const { runPushSend } = await import("./worker");
  const { subscribe } = await import("./realtime");
  const row = { id: "interaction", userId: "reader", storyId: "story", elementId: "e", notifiedAt: null as Date | null };
  let exists = true, archived = false, blocked = false, policyFailure = false, expired = false;
  const jobs: any[] = [], notices: any[] = [], wire: any[] = [], pushes: any[] = [];
  const stop = subscribe("reader", e => wire.push(e));
  const meta = () => ({ storyId: "story", authorId: "owner", audience: "everyone", archived,
    elements: [{ id: "e", type: "countdown", endsAt: "2020-01-01T00:00:00Z", label: "Private label" }] });
  const db: any = {
    storyInteraction: {
      findMany: async () => row.notifiedAt ? [] : [row], findFirst: async () => row,
      updateMany: async ({ data }: any) => { if (row.notifiedAt) return { count: 0 }; row.notifiedAt = data.notifiedAt; return { count: 1 }; },
    },
    storyMeta: { findMany: async () => [meta()] },
    story: { findMany: async () => exists ? [{ id: "story", userId: "owner", expiresAt: new Date(expired ? 0 : Date.now() + 60_000) }] : [] },
    user: { findMany: async () => [{ id: "owner", isPrivate: false, suspendedUntil: null }] },
    accountState: { findMany: async () => { if (policyFailure) throw new Error("unavailable"); return []; } },
    accountDeletion: { findMany: async () => [] }, mutedUser: { findMany: async () => [] }, follow: { findMany: async () => [] },
    blockedUser: { findMany: async () => blocked ? [{ blockerId: "owner", blockedId: "reader" }] : [] },
    uniqueNotification: { create: async ({ data }: any) => { notices.push(data); return data; } },
    job: { upsert: async ({ create }: any) => jobs.push(create.payload), create: async ({ data }: any) => jobs.push(data.payload) },
    pushSubscription: { findMany: async () => [{ id: "sub", userId: "reader", endpoint: "https://fcm.googleapis.com/fcm/send/testing", p256dh: "key", auth: "auth" }] },
  };
  db.$transaction = (fn: any) => fn(db);
  const deps = { config: { publicKey: "test", privateKey: "test", subject: "mailto:test@example.invalid" },
    send: async (_: unknown, payload: string) => { pushes.push(JSON.parse(payload)); throw Object.assign(new Error("Transient"), { statusCode: 503 }); } };
  try {
    policyFailure = true;
    await assert.rejects(notifyDueCountdowns(db, now, silent));
    assert.equal(row.notifiedAt, null);
    policyFailure = false;
    for (const blockedState of ["deleted", "archived", "blocked", "expired"]) {
      exists = blockedState !== "deleted"; archived = blockedState === "archived"; blocked = blockedState === "blocked"; expired = blockedState === "expired";
      assert.equal(await notifyDueCountdowns(db, now, silent), 0);
      assert.ok(row.notifiedAt); row.notifiedAt = null;
    }
    assert.deepEqual([jobs.length, notices.length, wire.length], [0, 0, 0]);
    exists = true; archived = false; blocked = false; expired = false;
    assert.equal(await notifyDueCountdowns(db, now, silent), 1);
    assert.equal(await notifyDueCountdowns(db, now, silent), 0);
    assert.deepEqual(notices, [{ userId: "reader", kind: "story_countdown_ended", payload: {} }]);
    assert.deepEqual(Object.keys(wire[0]).sort(), ["id", "type"]);
    assert.equal(jobs.length, 1);
    await runPushSend(db, { userIds: ["reader"], tag: "countdown:story:e", body: "old private label" }, silent, deps);
    assert.equal(pushes.length, 0, "legacy queued payloads cannot replay a label");
    await runPushSend(db, jobs[0], silent, deps);
    assert.deepEqual(pushes, [{ title: "incommon", body: "…", url: "/home", tag: "countdown" }]);
    assert.equal(jobs[1].countdownInteractionId, row.id);
    for (const state of ["deleted", "archived", "blocked"]) {
      exists = state !== "deleted"; archived = state === "archived"; blocked = state === "blocked";
      await runPushSend(db, jobs[1], silent, deps);
    }
    assert.equal(pushes.length, 1);
  } finally { stop(); }
});

test("purgeTrashedPosts deletes only posts past the 30 day cutoff", async () => {
  const posts = [
    {
      id: "old",
      imageUrl: "https://cdn.example.com/uploads/u1/a.jpg",
      linkImage: null,
      deletedAt: new Date("2026-11-01T00:00:00Z"),
    },
  ];
  const jobs: Record<string, unknown>[] = [];
  let deletedWhere: unknown;
  const db = {
    post: {
      findMany: async ({ where }: never) => {
        const cutoff = (where as { deletedAt: { lte: Date } }).deletedAt.lte;
        assert.equal(cutoff.toISOString(), "2026-11-15T12:00:00.000Z");
        return posts;
      },
      deleteMany: async ({ where }: never) => {
        deletedWhere = where;
        return { count: 1 };
      },
    },
    job: {
      create: async ({ data }: never) => {
        jobs.push(data as Record<string, unknown>);
        return data;
      },
      upsert: async ({ create }: never) => {
        jobs.push(create as Record<string, unknown>);
        return create;
      },
    },
  };
  assert.deepEqual(await purgeTrashedPosts(db, now, silent), { purged: 1, s3Jobs: 1 });
  assert.deepEqual(deletedWhere, { id: { in: ["old"] }, deletedAt: { lte: new Date("2026-11-15T12:00:00.000Z") } });
  assert.equal(jobs[0]!.type, "s3-delete");
});

test("S3 GC counts references across sources and dry-run deletes nothing", async () => {
  const key = "uploads/u1/a.jpg";
    const empty = { count: async () => 0, findMany: async () => [] };
  const db: Record<string, unknown> = {
    messageMeta: empty,
    sticker: {
      count: async ({ where }: never) => ("imageKey" in (where as object) ? 1 : 0),
      findMany: async () => [],
    },
    message: empty,
    post: { count: async () => 1, findMany: async () => [] },
    user: { count: async () => 0, findMany: async () => [] },
    story: empty,
    storyHighlight: empty,
    boardItem: empty,
    conversation: empty,
    conversationParticipant: empty,
    event: empty,
    project: empty,
    projectUpdate: empty,
    projectFile: empty,
    timeCapsule: { findMany: async () => [] },
    postMetaSocial: { findMany: async () => [] },
    profileMeta: { findMany: async () => [] },
    storyMeta: { findMany: async () => [] },
  };
  const refs = await countObjectReferences(db, key);
  assert.equal(refs.total, 2); // sticker.imageKey + post image/link/content
  assert.equal(refs.bySource["sticker.imageKey"], 1);
  assert.equal(refs.bySource["post.imageUrl/linkImage/content"], 1);
  assert.equal(await deleteUnreferencedObject(db, key, silent), "referenced");

  const orphanDb = { ...db, sticker: empty, post: empty };
  const logs: string[] = [];
  assert.equal(
    await deleteUnreferencedObject(orphanDb, key, (m) => logs.push(m), { dryRun: true }),
    "dry-run",
  );
  assert.ok(logs[0]!.includes("would delete"));
  // Keys outside uploads/ are never touched.
  assert.equal(await deleteUnreferencedObject(orphanDb, "private/x.jpg", silent), "skipped");
});

test("scheduled post signals are private author-only hints", async () => {
  const { subscribe } = await import("./realtime");
  const owner: unknown[] = [];
  const follower: unknown[] = [];
  const stopOwner = subscribe("owner", event => owner.push(event));
  const stopFollower = subscribe("follower", event => follower.push(event));
  try {
    await publishDuePosts({
      post: {
        findMany: async () => [{ id: "scheduled", authorId: "owner", content: "not in SSE" }],
        updateMany: async () => ({ count: 1 }),
      },
      follow: { findMany: async () => [{ followerId: "follower" }] },
    }, now, silent);
    assert.deepEqual(follower, []);
    assert.equal(owner.length, 1);
    assert.deepEqual(Object.keys(owner[0] as object).sort(), ["id", "type"]);
  } finally {
    stopFollower();
    stopOwner();
  }
});

test("post push delivery and targeted retries carry no stale content or identifiers", async () => {
  const { runPushSend } = await import("./worker");
  const { notificationFixture } = await import("../../test/notification-fixture");
  const { db: policy, posts, metadata } = notificationFixture(["root", "child"]);
  posts[1]!.parentId = "root";
  let muted = false;
  const retries: any[] = [];
  const sent: unknown[] = [];
  const db = {
    ...policy,
    threadMute: { findMany: async () => muted ? [{ threadKey: "root" }] : [] },
    notification: { findFirst: async ({ where }: any) => {
      assert.equal(where.id, "inbox-entry");
      assert.equal(where.readAt, null);
      return { recipientId: "reader", type: "REPLY", actorId: "writer", postId: "child" };
    } },
    pushSubscription: { findMany: async ({ where }: any) => {
      assert.deepEqual(where.userId.in, ["reader"]);
      return [{ id: "subscription", userId: "reader", endpoint: "https://fcm.googleapis.com/fcm/send/reader", p256dh: "k", auth: "a" }];
    } },
    job: { create: async ({ data }: any) => { retries.push(data.payload); return data; } },
  };
  const job = {
    userIds: ["reader", "other"], title: "hidden author", body: "hidden snippet", url: "/post/hidden", tag: "post:hidden",
  };
  const deps = {
    config: { publicKey: "test", privateKey: "test", subject: "mailto:test@example.invalid" },
    send: async (_subscription: unknown, payload: string) => {
      sent.push(JSON.parse(payload));
      throw Object.assign(new Error("Retry"), { statusCode: 503 });
    },
  };
  await runPushSend(db, job, silent, deps);
  assert.deepEqual(sent, [], "unscoped legacy jobs are not replayed");
  await runPushSend(db, { ...job, notificationId: "inbox-entry" }, silent, deps);
  const expected = { title: "incommon", body: "…", url: "/notifications", tag: "notifications" };
  assert.deepEqual(sent, [expected]);
  assert.deepEqual(retries, [{ ...expected, userIds: ["reader"], notificationId: "inbox-entry",
    subscriptionIds: ["subscription"], pushAttempt: 2 }]);
  muted = true;
  await runPushSend(db, retries[0]!, silent, deps);
  muted = false;
  metadata[0]!.visibility = "onlyMe";
  await runPushSend(db, retries[0]!, silent, deps);
  assert.equal(sent.length, 1, "mutes and changed audience stop queued retries");
  assert.equal(retries.length, 1);
});
