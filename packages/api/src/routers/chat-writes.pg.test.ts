import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { initRealtimeRedis, subscribe } from "../lib/realtime";
import { chatRouter } from "./chat";

test("chat writes and call catch-up on real PostgreSQL", {
  skip: process.env.RUN_CHAT_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  initRealtimeRedis({});
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const ids = [a, b, c];
  const caller = (id: string, database: unknown = db) =>
    chatRouter.createCaller({ db: database, session: { user: { username: "fixture_user", id } } } as never);
  const alice = caller(a), bob = caller(b);
  const received: string[] = [];
  const stop = subscribe(b, event => { received.push(event.type); });
  t.after(async () => {
    stop();
    try {
      await db.messageMeta.deleteMany({ where: { senderId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });

  await db.user.createMany({ data: ids.map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "test" + id.slice(0, 8),
    chatWhoCanMessage: id === b ? "following" : "everyone", chatWhoCanCall: "everyone",
  })) });
  await t.test("simultaneous conversation starts from both sides use a single DM", async () => {
    const charlie = caller(c);
    const opened = await Promise.all([
      alice.createDm({ userId: c }), charlie.createDm({ userId: a }),
      alice.createDm({ userId: c }), charlie.createDm({ userId: a }),
    ]);
    assert.equal(new Set(opened.map(result => result.conversationId)).size, 1);
    assert.equal(await db.conversation.count({ where: {
      type: "dm", AND: [
        { participants: { some: { userId: a } } },
        { participants: { some: { userId: c } } },
      ],
    } }), 1);
  });

  await t.test("removed DM membership cannot be revived by ordinary conversation creation", async () => {
    const thread = await alice.createDm({ userId: c });
    await alice.removeMember({ conversationId: thread.conversationId, userId: c });
    const removed = caller(c);
    await assert.rejects(removed.createDm({ userId: a }), { code: "FORBIDDEN" });
    await assert.rejects(removed.messages({ conversationId: thread.conversationId }), { code: "FORBIDDEN" });
    assert.equal((await db.conversationParticipant.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId: thread.conversationId, userId: c } },
    })).status, "removed");
    // This dedicated fixture is no longer needed by later DM tests.
    await db.conversation.delete({ where: { id: thread.conversationId } });
  });

  const { conversationId, requestPending } = await alice.createDm({ userId: b });
  assert.equal(requestPending, true);
  const group = { conversationId: (await alice.createGroup({ name: "Synthetic group", memberIds: [b, c] })).conversationId };
  await t.test("creating a group or requesting members never enrolls anyone; a voluntary join still works", async () => {
    const activeCount = () => db.conversationParticipant.count({ where: { ...group, status: "active" } });
    assert.equal(await activeCount(), 1);
    assert.deepEqual(await alice.addMembers({ ...group, userIds: [b, a, b, "missing"] }), { added: 0, requested: true });
    assert.equal(await activeCount(), 1);
    await assert.rejects(bob.getConversation(group), { code: "FORBIDDEN" });
    await assert.rejects(bob.messages(group), { code: "FORBIDDEN" });
    await assert.rejects(bob.addMembers({ ...group, userIds: [c] }), { code: "FORBIDDEN" });
    assert.equal((await bob.listConversations()).items.some(row => row.id === group.conversationId), false);
    const { token } = await alice.createInvite(group);
    await Promise.all([bob.joinByInvite({ token }), caller(c).joinByInvite({ token })]);
    assert.equal(await activeCount(), 3);
  });
  await t.test("targeted requests and self-subscription cannot restore a removed channel member", async () => {
    const channel = await alice.createChannel({ name: "Synthetic channel", isPublic: true });
    // Distinct concurrent memberships must not contend for a shared parent
    // lock then deadlock while upgrading to the invalidation trigger's lock.
    await Promise.all([bob.subscribe(channel), caller(c).subscribe(channel)]);
    assert.equal(await db.conversationParticipant.count({where:{...channel,status:"active"}}),3);
    await alice.setRole({ ...channel, userId: b, role: "moderator" });
    await bob.unsubscribe(channel);
    await bob.subscribe(channel);
    const member = () => db.conversationParticipant.findUniqueOrThrow({ where: {
      conversationId_userId: { ...channel, userId: b },
    } });
    assert.equal((await member()).role, "subscriber");
    // Pause just the voluntary departure's write, after its membership read.
    // The moderation operation must win regardless of the statement ordering.
    let markChecked!: () => void, resume!: () => void;
    const checked = new Promise<void>(resolve => { markChecked = resolve; });
    const resumeWrite = new Promise<void>(resolve => { resume = resolve; });
    const paused = db.$extends({ query: { conversationParticipant: {
      updateMany: async ({ args, query }) => { markChecked(); await resumeWrite; return query(args); },
    } } });
    const departure = caller(b, paused).unsubscribe(channel);
    await checked;
    try {
      await alice.removeMember({ ...channel, userId: b });
    } finally { resume(); }
    await assert.rejects(departure, { code: "CONFLICT" });
    assert.deepEqual(await alice.addMembers({ ...channel, userIds: [b] }), { added: 0, requested: true });
    assert.equal((await member()).status, "removed");
    await assert.rejects(bob.subscribe(channel), { code: "FORBIDDEN" });
    assert.equal((await member()).status, "removed");
  });
  await db.conversationParticipant.updateMany({
    where: { conversationId: { in: [conversationId, group.conversationId] } },
    data: { mutedUntil: new Date("2100-01-01") },
  });

  await t.test("a lost response can be replayed while the recipient is still deciding", async () => {
    const input = { conversationId, clientMessageId: randomUUID(), content: "Hello" };
    const original = await alice.sendMessage(input);
    assert.equal((await alice.sendMessage(input)).id, original.id);
    await assert.rejects(alice.sendMessage({ ...input, clientMessageId: randomUUID() }), { code: "FORBIDDEN" });
    assert.equal(await db.message.count({ where: { conversationId } }), 1);
    assert.equal(received.filter(type => type === "message").length, 1);
  });

  await t.test("a failed metadata write cannot leave a message or accept a request", async () => {
    const failMeta = db.$extends({
      query: { messageMeta: { create: async () => { throw new Error("metadata write failed"); } } },
    });
    const before = await db.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    await assert.rejects(caller(b, failMeta).sendMessage({ conversationId, content: "Reply" }), /metadata write failed/);
    const participant = await db.conversationParticipant.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId, userId: b } },
    });
    assert.equal(participant.status, "request");
    assert.equal(await db.message.count({ where: { conversationId, senderId: b } }), 0);
    assert.deepEqual((await db.conversation.findUniqueOrThrow({ where: { id: conversationId } })).lastMessageAt, before.lastMessageAt);
    const source = await db.message.findFirstOrThrow({ where: { conversationId, senderId: a } });
    await assert.rejects(caller(a, failMeta).forwardMessage({ ...group, messageId: source.id }), /metadata write failed/);
    assert.equal(await db.message.count({ where: group }), 0);
  });

  await t.test("concurrent group retries commit one message, one receipt and one event", async () => {
    const input = { ...group, clientMessageId: randomUUID(), content: "Group", poll: { question: "Coffee?", options: ["Yes", "No"] } };
    const countBefore = received.filter(type => type === "message").length;
    const sends = await Promise.all(Array.from({ length: 4 }, () => alice.sendMessage(input)));
    const messageId = sends[0]!.id;
    assert.ok(sends.every(message => message.id === messageId));
    assert.equal(await db.message.count({ where: group }), 1);
    assert.equal(await db.messageMeta.count({ where: group }), 1);
    assert.equal(received.filter(type => type === "message").length, countBefore + 1);
    await Promise.all(ids.map((id, i) => caller(id).voteChatPoll({ messageId, optionIndex: i % 2 })));
    const messages = await alice.messages(group);
    assert.deepEqual(messages.items[0]?.poll?.counts, [2, 1]);
    await bob.voteChatPoll({ messageId, optionIndex: 0 });
    assert.deepEqual((await bob.messages(group)).items[0]?.poll?.counts, [3, 0]);
  });

  await t.test("a concurrent send and forward share the same pending DM budget", async () => {
    const charlie = caller(c);
    const target = await charlie.createDm({ userId: b });
    await db.conversationParticipant.updateMany({
      where: { conversationId: target.conversationId }, data: { mutedUntil: new Date("2100-01-01") },
    });
    const source = await charlie.sendMessage({ ...group, content: "Forward me" });
    const results = await Promise.allSettled([
      charlie.sendMessage({ conversationId: target.conversationId, content: "Hello" }),
      charlie.forwardMessage({ conversationId: target.conversationId, messageId: source.id }),
    ]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.ok(results.some(result => result.status === "rejected" && result.reason.code === "FORBIDDEN"));
    assert.equal(await db.message.count({ where: { conversationId: target.conversationId } }), 1);
  });

  await t.test("simultaneous first replies accept once, deduplicate a retry and preserve a distinct message", async () => {
    const input = { conversationId, content: "Accepted", clientMessageId: randomUUID() };
    const separate = { conversationId, content: "And hello", clientMessageId: randomUUID() };
    const [first, retry, second] = await Promise.all([
      bob.sendMessage(input), bob.sendMessage(input), bob.sendMessage(separate),
    ]);
    assert.equal(first.id, retry.id);
    assert.notEqual(first.id, second.id);
    assert.equal(await db.message.count({ where: { conversationId, senderId: b } }), 2);
    assert.equal(await db.messageMeta.count({ where: { conversationId, senderId: b } }), 2);
    const member = await db.conversationParticipant.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId, userId: b } },
    });
    assert.equal(member.status, "active");
  });

  await t.test("signal catch-up keeps going past the first 500 rows, including timestamp ties", async () => {
    const { callId } = await alice.startCall({ conversationId, kind: "video" });
    const createdAt = new Date(Date.now() - 10_000);
    await db.callSignal.createMany({ data: Array.from({ length: 502 }, (_, i) => ({
      callId, createdAt, type: "ice", fromUserId: a, payload: {},
      id: callId + "-" + String(501 - i).padStart(3, "0"),
    })) });
    const { signalId } = await bob.signal({ callId, type: "answer", payload: {} });
    const first = await alice.pollSignals({ callId });
    assert.equal(first.items.length, 500);
    const second = await alice.pollSignals({ callId, sinceId: first.items.at(-1)!.id });
    assert.deepEqual(second.items.map(row => row.id), [callId + "-500", callId + "-501", signalId]);
    assert.deepEqual((await alice.pollSignals({ callId, sinceId: signalId })).items, []);
    const failSignal = db.$extends({
      query: { callSignal: { create: async () => { throw new Error("signal write failed"); } } },
    });
    await assert.rejects(caller(a, failSignal).signal({ callId, type: "hangup" }), /signal write failed/);
    const current = () => db.callLog.findUniqueOrThrow({ where: { id: callId } });
    assert.equal((await current()).status, "active");
    await alice.signal({ callId, type: "hangup" });
    await assert.rejects(bob.signal({ callId, type: "answer" }), { code: "CONFLICT" });
    assert.equal((await current()).status, "ended");
    assert.equal(await db.callSignal.count({ where: { callId, type: "answer" } }), 1);
  });
});
