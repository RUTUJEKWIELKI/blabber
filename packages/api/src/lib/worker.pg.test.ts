import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { cleanupExpired, publishDueMessages, purgeTrashedPosts, runAccountDeletions } from "./worker";

const quiet = () => undefined;
const now = new Date("2000-01-01T00:00:00.000Z");
const before = new Date(now.getTime() - 1);
const later = new Date(now.getTime() + 1);

test("worker sweeps against local PostgreSQL", {
  skip: process.env.RUN_WORKER_PG !== "1",
}, async (t) => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  assert.ok(!process.env.REDIS_URL);
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const senderId = randomUUID();
  const recipientId = randomUUID();
  const cancellable = randomUUID();
  const superseded = randomUUID();
  const due = randomUUID();
  const ids = [senderId, recipientId, cancellable, superseded, due];
  const conversationId = randomUUID();
  const scheduled = randomUUID();
  const second = "z-" + randomUUID();
  const muted = randomUUID();
  const blocked = randomUUID();
  const expired = randomUUID();
  const keys = [scheduled, second, muted, blocked, expired].map(id => "push-message:" + id);
  t.after(async () => {
    try {
      await db.job.deleteMany({ where: { dedupeKey: { in: keys } } });
      await db.messageMeta.deleteMany({ where: { conversationId } });
      await db.accountDeletion.deleteMany({ where: { userId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });

  // Global sweeps must not pick up any other fixture.
  assert.equal(await db.message.count({ where: { scheduledAt: { lte: now } } }), 0);
  assert.equal(await db.accountDeletion.count({ where: { deleteAfter: { lte: now } } }), 0);
  assert.equal(await db.post.count({ where: { deletedAt: { lte: now } } }), 0);
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test" })) });

  await t.test("expired stories and media cleanup jobs commit in bounded batches", async () => {
    assert.equal(await db.story.count({ where: { expiresAt: { lte: now } } }), 0);
    assert.equal(await db.note.count({ where: { expiresAt: { lte: now } } }), 0);
    assert.equal(await db.message.count({ where: { expiresAt: { lte: now } } }), 0);
    const stories = Array.from({ length: 202 }, (_, i) => ({
      userId: senderId, expiresAt: i === 201 ? later : before,
      mediaUrl: `https://assets.example.test/uploads/${senderId}/${i}.png`,
    }));
    const prefix = "s3-delete:uploads/" + senderId + "/";
    const jobs = () => db.job.count({ where: { dedupeKey: { startsWith: prefix } } });
    keys.push(...stories.map((_, i) => prefix + i + ".png"));
    await db.story.createMany({ data: stories });
    const failed = db.$extends({ query: { job: {
      async createMany() { throw new Error("Synthetic media queue failure"); },
    } } });
    await assert.rejects(cleanupExpired(failed, now, quiet));
    assert.equal(await db.story.count({ where: { userId: senderId } }), 202);
    assert.equal((await cleanupExpired(db, now, quiet)).stories, 200);
    assert.equal(await jobs(), 200);
    assert.equal((await cleanupExpired(db, now, quiet)).stories, 1);
    assert.equal(await jobs(), 201);
    assert.equal(await db.story.count({ where: { userId: senderId } }), 1);
  });

  await t.test("the 101st message reaches its recipient once, even with multiple workers", async () => {
    await db.conversation.create({ data: {
      id: conversationId, type: "dm", createdById: senderId,
      participants: { create: [{ userId: senderId }, { userId: recipientId }] },
    } });
    const earlier = Array.from({ length: 100 }, () => randomUUID());
    await db.message.createMany({ data: [
      ...earlier.map(id => ({ id, senderId, conversationId, scheduledAt: before })),
      { id: scheduled, senderId, conversationId, scheduledAt: now, content: "Due" },
      { id: second, senderId, conversationId, scheduledAt: now, content: "Still delivered" },
      { id: expired, senderId, conversationId, scheduledAt: before, expiresAt: now },
    ] });
    await db.messageMeta.createMany({ data: [
      ...earlier.map(messageId => ({ messageId, senderId, conversationId, publishedAt: before })),
      { messageId: scheduled, senderId, conversationId },
    ] });
    const failed = db.$extends({ query: { job: {
      async upsert({ args, query }) {
        if (args.where.dedupeKey === "push-message:" + scheduled) throw new Error("Synthetic push queue failure");
        return query(args);
      },
    } } });
    await assert.rejects(publishDueMessages(failed, now, quiet), /publish-messages: 1 transaction/);
    assert.equal(await db.job.count({ where: { dedupeKey: "push-message:" + second } }), 1);
    assert.equal((await db.messageMeta.findUniqueOrThrow({ where: { messageId: scheduled } })).publishedAt, null);
    const counts = await Promise.all([publishDueMessages(db, now, quiet), publishDueMessages(db, now, quiet)]);
    assert.equal(counts[0]! + counts[1]!, 1);
    assert.equal(await publishDueMessages(db, now, quiet), 0);
    assert.equal(await db.job.count({ where: { dedupeKey: "push-message:" + scheduled } }), 1);
    assert.equal(await db.job.count({ where: { dedupeKey: "push-message:" + expired } }), 0);
    assert.equal((await db.messageMeta.findUniqueOrThrow({ where: { messageId: scheduled } })).publishedAt?.getTime(), now.getTime());

    // Legacy scheduled messages lack a metadata row. Keep realtime, but respect mute.
    await db.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId: recipientId } },
      data: { mutedUntil: later },
    });
    await db.message.create({ data: { id: muted, senderId, conversationId, scheduledAt: now } });
    assert.equal(await publishDueMessages(db, now, quiet), 1);
    assert.equal(await db.job.count({ where: { dedupeKey: "push-message:" + muted } }), 0);
    await db.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId: recipientId } },
      data: { mutedUntil: null },
    });
    await db.blockedUser.create({ data: { blockerId: recipientId, blockedId: senderId } });
    await db.message.create({ data: { id: blocked, senderId, conversationId, scheduledAt: now } });
    assert.equal(await publishDueMessages(db, now, quiet), 0);
    assert.equal(await db.job.count({ where: { dedupeKey: "push-message:" + blocked } }), 0);
  });

  await t.test("a cancellation after the scan or a superseding request prevents deletion", async () => {
    await db.accountDeletion.createMany({ data: [
      { userId: cancellable, requestedAt: before, deleteAfter: now },
      { userId: superseded, requestedAt: before, deleteAfter: now },
      { id: "z-" + superseded, userId: superseded, requestedAt: now, deleteAfter: now },
      { userId: superseded, requestedAt: now, deleteAfter: later, cancelledAt: now },
    ] });
    const raced = db.$extends({ query: { accountDeletion: {
      async findMany({ args, query }) {
        const rows = await query(args);
        await db.accountDeletion.updateMany({ where: { userId: cancellable }, data: { cancelledAt: now } });
        return rows;
      },
    } } });
    assert.deepEqual(await runAccountDeletions(raced, now, quiet), { deleted: 0 });
    assert.equal(await db.user.count({ where: { id: { in: [cancellable, superseded] } } }), 2);
    assert.equal(await db.accountDeletion.count({ where: { userId: superseded, cancelledAt: null } }), 0);
  });

  await t.test("failed deletion rolls back its claim and a retry deletes once", async () => {
    const verification = await db.feedback.create({ data: { userId: due, category: "verification", message: "" } });

    const request = await db.accountDeletion.create({ data: { userId: due, requestedAt: before, deleteAfter: now } });
    const failed = db.$extends({ query: { user: {
      async $allOperations() { throw new Error("Synthetic user write failure"); },
    } } });
    await assert.rejects(runAccountDeletions(failed, now, quiet));
    assert.equal((await db.accountDeletion.findUniqueOrThrow({ where: { id: request.id } })).completedAt, null);
    assert.ok(await db.user.findUnique({ where: { id: due } }));
    assert.ok(await db.feedback.findUnique({ where: { id: verification.id } }));
    const counts = await Promise.all([runAccountDeletions(db, now, quiet), runAccountDeletions(db, now, quiet)]);
    assert.equal(counts[0]!.deleted + counts[1]!.deleted, 1);
    assert.equal(await db.user.findUnique({ where: { id: due } }), null);
    assert.equal(await db.feedback.findUnique({ where: { id: verification.id } }), null);
    assert.ok((await db.accountDeletion.findUniqueOrThrow({ where: { id: request.id } })).completedAt);
  });

  await t.test("restoring and retrashing a scanned post renews its retention period", async () => {
    const expiredAt = new Date("1999-01-01T00:00:00Z");
    const { id } = await db.post.create({ data: { authorId: senderId, content: "Keep", deletedAt: expiredAt } });
    const raced = db.$extends({ query: { post: {
      async findMany({ args, query }) {
        const rows = await query(args);
        await db.post.update({ where: { id }, data: { deletedAt: now } });
        return rows;
      },
    } } });
    assert.equal((await purgeTrashedPosts(raced, now, quiet)).purged, 0);
    assert.ok(await db.post.findUnique({ where: { id } }));
  });
});
