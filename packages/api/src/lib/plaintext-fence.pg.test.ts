import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "../routers/chat";
import { socialRouter } from "../routers/social";
import { readBotThread, sendBotMessage } from "./bot-chat";

// This suite uses two real transactions. Mock Prisma cannot exercise the
// database triggers that protect unmodified or stale service instances.
test("legacy plaintext fences on disposable PostgreSQL", { skip: process.env.RUN_CHAT_PG !== "1" }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true"); assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test"); assert.equal(url.username, "blabber");
  const db = createPrismaClient({ DATABASE_URL: url.toString() });
  const owner = randomUUID(), guest = randomUUID();
  const session = { db, session: { user: { username: "fixture_user", id: owner } } } as never;
  const chat = chatRouter.createCaller(session);
  const make = async () => (await db.conversation.create({ data: { id: randomUUID(), type: "group", createdById: owner } })).id;
  const seal = (id: string) => db.$executeRaw`UPDATE "conversation" SET "plaintextWritesClosed"=true WHERE id=${id}`;
  const content = "synthetic private marker";
  t.after(async () => {
    try {
      await db.storyInteraction.deleteMany({ where: { userId: { in: [owner, guest] } } });
      await db.messageMeta.deleteMany({ where: { senderId: { in: [owner, guest] } } });
      await db.user.deleteMany({ where: { id: { in: [owner, guest] } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: [owner, guest].map(id => ({ id, role: id === owner ? "admin" : "user", name: "Fixture", username: `f${id.slice(0,8)}`, email: `${id}@example.test` })) });
  await t.test("actual send, scheduled, forward and story paths cannot write to a closed DM", async () => {
    const { conversationId } = await chat.createDm({ userId: guest });
    await seal(conversationId);
    assert.equal((await chat.getConversation({ conversationId })).plaintextWritesClosed, true);
    const story = await db.story.create({ data: { userId: guest, text: "Fixture", expiresAt: new Date(Date.now() + 60_000) } });
    const social = socialRouter.createCaller(session);
    const source = await chat.createGroup({ name: "Fixture", memberIds: [] });
    const sent = await chat.sendMessage({ ...source, content: "unaffected legacy thread" });
    assert.equal(sent.content, "unaffected legacy thread");
    for (const attempt of [
      () => chat.sendMessage({ conversationId, content }),
      () => chat.sendMessage({ conversationId, content, scheduledAt: new Date(Date.now() + 60_000) }),
      () => chat.sendMessage({ conversationId, poll: { question: content, options: ["a", "b"] } }),
      () => chat.forwardMessage({ conversationId, messageId: sent.id }),
      () => social.replyStory({ storyId: story.id, text: content }),
      () => social.reactStory({ storyId: story.id, emoji: "👍" }),
    ]) await assert.rejects(attempt);
    assert.equal(await db.message.count({ where: { conversationId } }), 0);
    assert.equal(await db.messageMeta.count({ where: { conversationId } }), 0);
    assert.equal(await db.storyInteraction.count({ where: { userId: owner, storyId: story.id } }), 0);
    await assert.rejects(db.$executeRaw`UPDATE "conversation" SET "plaintextWritesClosed"=false WHERE id=${conversationId}`);
    await assert.rejects(db.$executeRaw`UPDATE "conversation" SET "isPublic"=true WHERE id=${conversationId}`);
    await assert.rejects(db.message.update({ where: { id: sent.id }, data: { conversationId } }));
    // No rerouting legacy attachment/scheduler side rows or channel comments.
    await assert.rejects(db.messageMeta.create({ data: { messageId: randomUUID(), conversationId, senderId: owner, mediaKey: "synthetic" } }));
    await assert.rejects(db.channelComment.create({ data: { messageId: sent.id, conversationId, authorId: owner, content } }));
    await assert.rejects(seal(source.conversationId));
  });
  await t.test("bots, live room text and reactions use independent fences", async () => {
    const tokenId = randomUUID();
    const bot = await db.botAccount.create({ data: { ownerId: owner, handle: `f${owner.slice(0,8)}`, name: "Fixture", enabled: true, tokenId, tokenHash: tokenId.replaceAll("-", "").repeat(2), tokenExpiresAt: new Date(Date.now()+60_000) } });
    const b = await db.botConversation.create({ data: { botId: bot.id, userId: guest, replyUntil: new Date(Date.now()+60_000) } });
    assert.equal((await readBotThread(db, { botId: bot.id, userId: owner, threadId: b.id, tokenId })).canSend, true);
    await db.$executeRaw`UPDATE "bot_conversation" SET "plaintextWritesClosed"=true WHERE id=${b.id}`;
    await assert.rejects(sendBotMessage(db,{ botId: bot.id, userId: guest },content));
    await assert.rejects(sendBotMessage(db,{ botId: bot.id, userId: owner, tokenId, threadId: b.id },content));
    await assert.rejects(db.botMessage.create({ data: { actorId: guest, conversationId: b.id, fromBot:false, content } }));
    assert.equal(await db.botMessage.count({ where:{ conversationId:b.id } }),0);
    const room = await db.liveRoom.create({ data: { title: "Fixture", hostId: owner, isPublic:false, participants: { create: { userId:owner, role:"host" } } } });
    await db.$executeRaw`UPDATE "live_room" SET "plaintextWritesClosed"=true WHERE id=${room.id}`;
    await assert.rejects(chat.sendLiveChat({ roomId:room.id, content }));
    await assert.rejects(chat.liveReact({ roomId:room.id, emoji:"👍" }));
    await assert.rejects(db.$executeRaw`UPDATE "live_room" SET "plaintextWritesClosed"=false WHERE id=${room.id}`);
    assert.equal(await db.liveRoomMessage.count({ where:{ roomId:room.id } }),0);
  });
  await t.test("concurrent send and activation serialize in either order", async () => {
    for (const closeFirst of [true, false]) {
      const id = await make();
      let contender!: Promise<unknown>;
      // Explicitly observe the second backend waiting; no timing-only race test.
      await db.$transaction(async tx => {
        const [session] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        if (closeFirst) await tx.$executeRaw`UPDATE "conversation" SET "plaintextWritesClosed"=true WHERE id=${id}`;
        else await tx.message.create({ data: { conversationId:id, senderId:owner, content } });
        let announce!: (pid:number) => void;
        const secondPid = new Promise<number>(resolve => { announce = resolve; });
        const action = db.$transaction(async second => {
          const [connected] = await second.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          announce(connected!.pid);
          if (closeFirst) await second.message.create({ data:{ conversationId:id,senderId:owner,content } });
          else await second.$executeRaw`UPDATE "conversation" SET "plaintextWritesClosed"=true WHERE id=${id}`;
        }, {timeout:8000});
        contender = assert.rejects(action);
        const pid = await secondPid;
        const until=Date.now()+5000; let blocked=false;
        do {
          const [lock] = await tx.$queryRaw<{ blocked:boolean }[]>`
            SELECT ${session!.pid}::int=ANY(pg_blocking_pids(${pid}::int)) AS blocked`;
          blocked=lock?.blocked === true; if (!blocked) await wait(10);
        } while (!blocked && Date.now()<until);
        assert.ok(blocked, "second backend did not reach the lock");
      }, { timeout:8000 });
      await contender;
      assert.equal(await db.message.count({ where:{ conversationId:id } }),closeFirst?0:1);
    }
  });
  await t.test("a legacy writer whose repeatable-read snapshot predates closure cannot write", async () => {
    const id=await make();
    await assert.rejects(db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "conversation" WHERE id=${id}`;
      await seal(id);
      await tx.message.create({ data:{ conversationId:id,senderId:owner,content } });
    },{ isolationLevel:"RepeatableRead" }));
    assert.equal(await db.message.count({ where:{ conversationId:id } }),0);
  });
});
