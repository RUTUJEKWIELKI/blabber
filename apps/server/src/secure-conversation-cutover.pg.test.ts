import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "@blabber/api/routers/chat";
import { socialRouter } from "@blabber/api/routers/social";
import { publishDueMessages } from "@blabber/api/lib/worker";
import { registerSecureInbox } from "./secure-inbox";
import type { InboxRelay } from "./secure-inbox-relay";
import { forwardMappedCiphertext } from "./secure-send-bridge";

const origin = "http://localhost:3001";
const matrixOrigin = "http://127.0.0.1:18008";
const marker = "Synthetic legacy message. Not ciphertext.";

// The actual API, Prisma client, SQL migrations and worker are exercised; the
// broker's room-creation port is a deterministic local-only fixture. The real
// Matrix protocol and independent device UX are tested by the Chromium smoke.
test("ordinary-conversation cutover is consensual, preserves labeled legacy history, and closes legacy writers", {
  skip: process.env.RUN_CUTOVER_PG !== "1",
}, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({ DATABASE_URL: url.href });
  const ids = Array.from({ length: 3 }, () => randomUUID());
  const [a, b, outsider] = ids as [string, string, string];
  const sessions = ids.map(() => randomUUID());
  const servers = ids.map(() => Fastify());
  const users = ids.map(id => ({ id, name: "Cutover fixture", username: `f${id.slice(0, 8)}`, email: `${id}@example.invalid` }));
  const handles = new Map<string, string>(users.map(user => [user.id, user.username]));
  const rooms: { creator: string; roster: string[]; generation: string; roomId: string }[] = [];
  const relay: InboxRelay = {
    publicOrigin: matrixOrigin,
    newId: () => `@ic_${randomUUID().replaceAll("-", "")}:pilot.invalid`,
    async register() {}, async login() { return randomUUID(); }, async revokeAll() {},
    async createSealedRoom(creator, roster, generation) {
      const roomId = `!${randomUUID().replaceAll("-", "")}:pilot.invalid`;
      rooms.push({ creator, roster: [...roster], generation, roomId });
      return roomId;
    },
  };
  await db.user.createMany({ data: users });
  await db.session.createMany({ data: ids.map((id, i) => ({ id: sessions[i]!, userId: id, token: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) })) });
  await db.follow.createMany({ data: [{ followerId: a, followingId: b }, { followerId: b, followingId: a }] });
  t.after(async () => {
    try {
      await Promise.all(servers.map(server => server.close()));
      await db.storyInteraction.deleteMany({ where: { userId: { in: ids } } });
      await db.messageMeta.deleteMany({ where: { senderId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });
  servers.forEach((server, i) => registerSecureInbox(server, {
    db, relay, origins: [origin], redis: null, conversationCutover: true,
    session: async () => ({ userId: ids[i]!, sessionId: sessions[i]!, sessionCreatedAt: new Date() }),
  }));
  const call = (index: number, path: string, payload: object) => servers[index]!.inject({
    method: "POST", url: `/api/secure-messages/${path}`, headers: { origin }, payload,
  });
  const enroll = async (index: number) => {
    const response = await call(index, "session", { expectedOwnerId: ids[index], expectedHomeserverOrigin: matrixOrigin });
    assert.equal(response.statusCode, 200);
    return response.json() as { userId: string; deviceBinding: string };
  };
  const bindings = await Promise.all(ids.map((_, i) => enroll(i)));
  const ctx = (id: string) => ({ db, session: { user: { username: handles.get(id), id } } }) as never;
  const alice = chatRouter.createCaller(ctx(a));
  const bob = chatRouter.createCaller(ctx(b));
  const third = chatRouter.createCaller(ctx(outsider));
  const social = socialRouter.createCaller(ctx(a));
  const { conversationId } = await alice.createDm({ userId: b });
  await db.conversationParticipant.updateMany({ where: { conversationId }, data: { mutedUntil: new Date("2100-01-01") } });
  const historical = await alice.sendMessage({ conversationId, content: marker, poll: { question: "Legacy poll?", options: ["Yes", "No"] } });
  const erase = await alice.sendMessage({ conversationId, content: "Old text eligible for deletion" });
  const scheduledAt = new Date(Date.now() + 60_000);
  const scheduled = await alice.sendMessage({ conversationId, content: "Old scheduled text", scheduledAt });
  const forwardingSource = await alice.createGroup({ name: "Unrelated legacy fixture", memberIds: [] });
  const unrelated = await alice.sendMessage({ ...forwardingSource, content: "Independent conversation" });
  const story = await db.story.create({ data: { userId: b, text: "Fixture story", expiresAt: new Date(Date.now()+300_000) } });
  const request = (i: number, action: string, data: object = {}) => call(i, `conversations/${action}`, {
    conversationId, expectedOwnerId: ids[i], ...data,
  });
  const closed = () => db.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { plaintextWritesClosed: true } });
  const status = async (i: number, data: object = {}) => {
    const res = await request(i, "status", data);
    assert.equal(res.statusCode, 200);
    return res.json();
  };
  const activate = (i: number, epoch: number) => request(i, "activate", { epoch, deviceBinding: bindings[i]!.deviceBinding });
  const consent = (i: number, epoch: number, agree = true) => request(i, "consent", { epoch, agree });

  await t.test("unpublished scheduled rows block the cutover instead of silently publishing later", async () => {
    const response = await request(0, "request");
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "scheduled_pending");
    assert.deepEqual(await closed(), { plaintextWritesClosed: false });
    assert.equal((await db.messageMeta.findUniqueOrThrow({ where: { messageId: scheduled.id } })).publishedAt, null);
    // Move the fixture clock's due row into the past; the broker also checks
    // PostgreSQL wall time and must not accept a future timestamp merely
    // because a worker claimed it with a synthetic clock.
    await db.message.update({ where: { id: scheduled.id }, data: { scheduledAt: new Date(Date.now() - 1000) } });
    await publishDueMessages(db, new Date(), () => undefined);
    assert.ok((await db.messageMeta.findUniqueOrThrow({ where: { messageId: scheduled.id } })).publishedAt);
    assert.equal(rooms.length, 0);
  });

  let epoch: number;
  let firstRoom: string;
  await t.test("two explicit consents and a current binding are required; nonmembers never receive mappings", async () => {
    assert.equal((await request(2, "status")).statusCode, 404);
    assert.equal((await request(2, "request")).statusCode, 404);
    const started = await request(0, "request");
    assert.equal(started.statusCode, 200, "request failed: " + started.json().error);
    const pending = started.json();
    epoch = pending.epoch;
    assert.equal(pending.state, "pending");
    assert.equal(pending.consentCount, 0);
    assert.equal((await consent(0, epoch)).statusCode, 200);
    assert.equal((await activate(0, epoch)).statusCode, 409);
    assert.equal(rooms.length, 0);
    assert.equal((await consent(1, epoch)).statusCode, 200);
    const expires=new Date(Date.now()+2000);
    await db.conversation.update({ where: { id: conversationId }, data: { legacyChatUploadUntil: expires } });
    const waitingForUpload=await activate(0, epoch);
    assert.equal(waitingForUpload.statusCode,409);
    assert.equal(waitingForUpload.json().error,"upload_pending");
    assert.equal(rooms.length,0);
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,expires.getTime()-Date.now()+150)));
    const activated = await activate(0, epoch);
    assert.equal(activated.statusCode, 200, "activation failed: " + activated.json().error);
    const active = activated.json();
    firstRoom = active.roomId;
    assert.equal(active.state, "active");
    assert.ok(active.roomId);
    assert.equal(rooms.length, 1);
    assert.deepEqual(rooms[0]!.roster.slice().sort(), bindings.slice(0, 2).map(binding => binding.userId).sort());
    assert.deepEqual(await closed(), { plaintextWritesClosed: true });
    assert.equal((await status(1)).roomId, null);
    assert.equal((await status(1, { deviceBinding: bindings[1]!.deviceBinding })).roomId, firstRoom);
    assert.equal((await request(2, "status", { deviceBinding: bindings[0]!.deviceBinding })).statusCode, 404);
    await assert.rejects(third.messages({ conversationId }));
  });

  await t.test("all ordinary text, media, scheduling, story replies, forwarding and history mutators fail closed", async () => {
    const before = await db.message.count({ where: { conversationId } });
    const metaBefore = await db.messageMeta.count({ where: { conversationId } });
    for (const attempt of [
      () => alice.sendMessage({ conversationId, content: "New ordinary text" }),
      () => bob.sendMessage({ conversationId, content: "Reply", replyToId: historical.id }),
      () => alice.sendMessage({ conversationId, content: "Scheduled future text", scheduledAt: new Date(Date.now()+120_000) }),
      () => alice.sendMessage({ conversationId, content: "New image", mediaKey: `uploads/${a}/fixture.png`, mediaType: "image", mediaName: "fixture.png" }),
      () => bob.sendMessage({ conversationId, poll: { question: "New poll", options: ["a", "b"] } }),
      () => alice.forwardMessage({ conversationId, messageId: unrelated.id }),
      () => social.replyStory({ storyId: story.id, text: "Plain story reply" }),
      () => social.reactStory({ storyId: story.id, emoji: "👍" }),
      () => alice.editMessage({ messageId: historical.id, content: "Edited old text" }),
      () => alice.pinMessage({ messageId: historical.id, pinned: true }),
      () => bob.react({ messageId: historical.id, emoji: "👍" }),
      () => bob.favoriteMessage({ messageId: historical.id }),
      () => bob.voteChatPoll({ messageId: historical.id, optionIndex: 0 }),
    ]) await assert.rejects(attempt);
    assert.equal(await db.message.count({ where: { conversationId } }), before);
    assert.equal(await db.messageMeta.count({ where: { conversationId } }), metaBefore);
    assert.equal(await db.storyInteraction.count({ where: { storyId: story.id, userId: a } }), 0);
    const history = await bob.messages({ conversationId });
    assert.equal(history.items.find(m => m.id === historical.id)?.content, marker);
    assert.equal((await bob.getConversation({ conversationId })).plaintextWritesClosed, true);
    assert.equal((await alice.deleteMessage({ messageId: erase.id })).deleted, true);
    assert.equal((await db.message.findUniqueOrThrow({ where: { id: erase.id } })).content, null);
    assert.equal((await alice.sendMessage({ ...forwardingSource, content: "Unrelated legacy remains available" })).content, "Unrelated legacy remains available");
  });

  const syntheticEnvelope = { algorithm: "m.megolm.v1.aes-sha2" as const, ciphertext: "Y2lwaGVydGV4dA", session_id: "c2Vzc2lvbg" };
  let senderDevice: {mxid:string,deviceId:string};
  let dispatched=0;
  let uncertain=false;
  const relaySend = {
    async whoami() { return senderDevice; },
    async send() {
      dispatched++;
      // A separate DB query sees the durable reservation before the actual
      // external write, even while the dispatch transaction owns the lock.
      const current=await db.secureConversationGeneration.findUniqueOrThrow({where:{roomId:firstRoom}});
      assert.ok(current.pendingSendId);
      assert.ok(current.pendingSendAt);
      if(uncertain) throw new Error("Synthetic transport outcome unknown");
      return {event_id:"$fixture"};
    },
  };
  await t.test("mapped send reserves before dispatch, clears confirmed marker, and quarantines an uncertain write", async () => {
    const device = await db.secureInboxDevice.findFirstOrThrow({where:{mxid:bindings[0]!.userId}});
    senderDevice={mxid:device.mxid,deviceId:device.deviceId};
    const dispatch=(actor=senderDevice,txn="m123.0")=>forwardMappedCiphertext(db,relaySend,actor,"fixture-token",firstRoom,txn,syntheticEnvelope);
    assert.deepEqual(await dispatch(),{event_id:"$fixture"});
    assert.equal(dispatched,1);
    assert.equal((await db.secureConversationGeneration.findUniqueOrThrow({where:{roomId:firstRoom}})).pendingSendId,null);
    uncertain=true;
    await assert.rejects(dispatch(senderDevice,"m123.1"));
    assert.equal(dispatched,2);
    const pending=await db.secureConversationGeneration.findUniqueOrThrow({where:{roomId:firstRoom}});
    assert.ok(pending.pendingSendId);
    await assert.rejects(dispatch(senderDevice,"m123.2"));
    assert.equal(dispatched,2);
    assert.equal((await db.secureConversationGeneration.findUniqueOrThrow({where:{roomId:firstRoom}})).pendingSendId,pending.pendingSendId);
  });

  await t.test("identity reset retires the active generation; stale consent/activation cannot reopen ordinary writes", async () => {
    const reset = await call(0, "reset", { expectedUserId: bindings[0]!.userId, expectedHomeserverOrigin: matrixOrigin, confirm: "reset_secure_inbox" });
    assert.equal(reset.statusCode, 200);
    const after = await status(1, { deviceBinding: bindings[1]!.deviceBinding });
    assert.equal(after.state, "invalidated");
    assert.ok(after.epoch > epoch);
    assert.equal(after.roomId, null);
    assert.equal((await activate(1, epoch)).statusCode, 409);
    assert.equal((await consent(1, epoch)).statusCode, 409);
    assert.deepEqual(await closed(), { plaintextWritesClosed: true });
    await assert.rejects(bob.sendMessage({ conversationId, content: "No downgrade after reset" }));
    assert.equal(rooms[0]!.roomId, firstRoom);
    const prior=dispatched;
    await assert.rejects(forwardMappedCiphertext(db,relaySend,senderDevice,"fixture-token",firstRoom,"m123.3",syntheticEnvelope));
    assert.equal(dispatched,prior);
  });
});
