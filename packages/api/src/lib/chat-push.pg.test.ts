import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "../routers/chat";
import { runPushSend, type PushJobPayload } from "./worker";

// Real membership, block and delivery queries. The sender is injected; no network push.
test("chat push hints recheck membership, visibility and preferences at each delivery", { skip: process.env.RUN_CHAT_PG !== "1" }, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const sender = randomUUID(), recipient = randomUUID(), outsider = randomUUID();
  const conversationId = randomUUID(), messageId = randomUUID();
  const ids = [sender, recipient, outsider];
  const inviteToken = randomUUID();
  const now = new Date();
  const before = new Date(+now - 1000), after = new Date(+now + 10_000);
  const sent: unknown[] = [];
  const retryIds: string[] = [];
  const deps = {
    now, config: { publicKey: "test", privateKey: "test", subject: "mailto:test@example.invalid" },
    send: async (_subscription: unknown, payload: string) => { sent.push(JSON.parse(payload)); },
  };
  t.after(async () => {
    try {
      await db.accountState.deleteMany({ where: { userId: { in: ids } } });
      await db.accountDeletion.deleteMany({ where: { userId: { in: ids } } });
      await db.job.deleteMany({ where: { id: { in: retryIds } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test" })) });
  await db.conversation.create({ data: { id: conversationId, type: "group", createdById: sender, inviteToken,
    participants: { create: [{ userId: sender, role: "owner", joinedAt: before }, { userId: recipient, joinedAt: before }] } } });
  await db.message.create({ data: { id: messageId, conversationId, senderId: sender, content: "Synthetic private text", createdAt: now } });
  for (const userId of [recipient, outsider]) await db.pushSubscription.create({ data: {
    userId, endpoint: "https://fcm.googleapis.com/fcm/send/test-" + userId, p256dh: "sample", auth: "sample",
  } });
  const job = { messageId, userIds: [recipient, outsider] };
  const emit = async (payload: PushJobPayload = job) => (await runPushSend(db, payload, () => {}, deps)).sent;
  const participant = { conversationId_userId: { conversationId, userId: recipient } };
  const writer = chatRouter.createCaller({ db, session: { user: { id: sender, username: "test_writer" } } } as never);
  const fresh = await writer.sendMessage({ conversationId, content: "Ordinary message from a synthetic account" });
  const queued = await db.job.findUniqueOrThrow({ where: { dedupeKey: "push-message:" + fresh.id } });
  retryIds.push(queued.id);
  assert.deepEqual(queued.payload, { messageId: fresh.id, userIds: [recipient] });
  assert.equal(await emit({ userIds: [recipient], tag: "conversation:" + conversationId, url: "/messages/" + conversationId, body: "old private text" }), 0);
  assert.equal(await emit(), 1);
  assert.deepEqual(sent, [{ title: "incommon", body: "…", url: "/messages", tag: "chat" }]);
  const first = await runPushSend(db, job, () => {}, { ...deps, send: async () => { throw Object.assign(new Error("Transient"), { statusCode: 503 }); } });
  assert.equal(first.retryQueued, true);
  const retry = await db.job.findFirstOrThrow({ where: { type: "push-send", payload: { path: ["messageId"], equals: messageId } } });
  retryIds.push(retry.id);
  const retryJob = retry.payload as PushJobPayload;
  assert.deepEqual(retryJob.userIds, [recipient]);
  assert.equal(retryJob.messageId, messageId);
  assert.ok(!JSON.stringify(retryJob).includes("Synthetic private text"));
  for (const status of ["removed", "left", "invited", "request"]) {
    await db.conversationParticipant.update({ where: participant, data: { status } });
    assert.equal(await emit(retryJob), 0);
  }
  await db.conversationParticipant.update({ where: participant, data: { status: "left", leftAt: now } });
  const reader = chatRouter.createCaller({ db, session: { user: { id: recipient, username: "test_reader" } } } as never);
  await reader.joinByInvite({ token: inviteToken });
  const renewed = await db.conversationParticipant.findUniqueOrThrow({ where: participant });
  assert.equal(renewed.status, "active");
  assert.ok(+renewed.joinedAt > +now);

  assert.equal(await emit(retryJob), 0);
  await db.conversationParticipant.update({ where: participant, data: { joinedAt: before, mutedUntil: after } });
  assert.equal(await emit(retryJob), 0);
  await db.conversationParticipant.update({ where: participant, data: { mutedUntil: null, lastReadAt: now } });
  assert.equal(await emit(retryJob), 0);
  await db.conversationParticipant.update({ where: participant, data: { lastReadAt: null } });
  for (const [blockerId, blockedId] of [[sender, recipient], [recipient, sender]] as const) {
    await db.blockedUser.create({ data: { blockerId, blockedId } });
    assert.equal(await emit(retryJob), 0);
    await db.blockedUser.deleteMany({ where: { blockerId, blockedId } });
  }
  await db.mutedUser.create({ data: { muterId: recipient, mutedId: sender } });
  assert.equal(await emit(retryJob), 0);
  await db.mutedUser.deleteMany({ where: { muterId: recipient, mutedId: sender } });
  for (const userId of [sender, recipient]) {
    await db.user.update({ where: { id: userId }, data: { suspendedUntil: after } });
    assert.equal(await emit(retryJob), 0);
    await db.user.update({ where: { id: userId }, data: { suspendedUntil: null } });
    await db.accountState.create({ data: { userId, deactivatedAt: now } });
    assert.equal(await emit(retryJob), 0);
    await db.accountState.deleteMany({ where: { userId } });
    await db.accountDeletion.create({ data: { userId, deleteAfter: after } });
    assert.equal(await emit(retryJob), 0);
    await db.accountDeletion.deleteMany({ where: { userId } });
  }
  for (const state of [{ deletedAt: now }, { expiresAt: before }, { scheduledAt: after }]) {
    await db.message.update({ where: { id: messageId }, data: { deletedAt: null, expiresAt: null, scheduledAt: null, ...state } });
    assert.equal(await emit(retryJob), 0);
  }
  await db.message.update({ where: { id: messageId }, data: { scheduledAt: null } });
  assert.equal(await emit(retryJob), 1);
  await db.conversationParticipant.update({ where: { conversationId_userId: { conversationId, userId: sender } }, data: { status: "left" } });
  assert.equal(await emit(retryJob), 0);
});
