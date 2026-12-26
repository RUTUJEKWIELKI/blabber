import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { readChatPushRecipients } from "../lib/chat-push";
import { cleanupExpired, publishDueMessages } from "../lib/worker";
import { chatRouter } from "./chat";
import { etap1Router } from "./etap1";
import { groupInvitationsRouter } from "./group-invitations";
import { socialRouter } from "./social";
import { uploadRouter } from "./upload";

/** Irreversible synthetic policy fixture; always its own fresh CI database. */
test("existing mandatory encryption freezes all ordinary writers before marker and exposes only proven published legacy archive plus sender-only held drafts", {
  skip: process.env.RUN_NATIVE_MLS_EXISTING_API_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const owners = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
  const [a, b, c, d, e] = owners;
  const username = (id: string) => "f" + id.slice(0, 8);
  const ctx = (id: string) => ({ db, session: { user: { username: username(id), id } } }) as never;
  const chat = (id: string) => chatRouter.createCaller(ctx(id));
  const inbox = (id: string) => groupInvitationsRouter.createCaller(ctx(id));
  const receive = (id: string) => inbox(id).list({ viewerId: id });
  const sync = (id: string) => etap1Router.createCaller(ctx(id));
  const convert = async (id: string) => {
    const [row] = await db.$queryRaw<{ result: string }[]>`SELECT incommon_convert_native_existing_required(${id}) AS result`;
    assert.equal(row?.result, "converted");
  };
  t.after(async () => {
    try {
      await db.$transaction(async tx => {
        await tx.storyInteraction.deleteMany({ where: { userId: { in: owners } } });
        // Whole-thread cascade is deliberate fixture erasure. Remove the
        // parent first; a held draft must reject an independent side-row GC.
        await tx.conversation.deleteMany({ where: { createdById: { in: owners } } });
        await tx.messageMeta.deleteMany({ where: { senderId: { in: owners } } });
        await tx.user.deleteMany({ where: { id: { in: owners } } });
      });
    } finally { await db.$disconnect(); }
  });

  await db.user.createMany({ data: owners.map(id => ({
    id, name: "Synthetic " + username(id), username: username(id),
    email: id + "@example.test", chatWhoCanInvite: "everyone",
    chatWhoCanMessage: id === d ? "nobody" : "everyone",
  })) });
  assert.deepEqual(await chat(a).nativeEncryptionPolicyStatus(), { birthRequired: false, existing: "disabled", privateMessagingRequired: false, registeredPrivateDevice: false, setupOwnerId: a });
  const { conversationId } = await chat(a).createGroup({ name: "Existing ordinary group" });
  const group = { conversationId };
  const { token } = await chat(a).createInvite(group);
  await chat(b).joinByInvite({ token });
  await chat(a).addMembers({ ...group, userIds: [c] });
  const invitation = (await receive(c)).find(row => row.name === "Existing ordinary group")!;
  assert.ok(invitation);
  const direct = await chat(a).createDm({ userId: d });
  assert.equal(direct.requestPending, true);
  const priorRequestMessage = await chat(a).sendMessage({ conversationId: direct.conversationId, content: "OLD-REQUEST" });
  const channel = await chat(a).createChannel({ name: "Excluded ordinary channel" });
  const immediate = await chat(a).sendMessage({ ...group, content: "OLD-PUBLISHED https://example.test/one" });
  const publishedSchedule = await chat(a).sendMessage({ ...group, content: "OLD-PUBLISHED-SCHEDULE https://example.test/two", scheduledAt: new Date(Date.now() - 60_000) });
  const future = await chat(a).sendMessage({ ...group, content: "PRIVATE-HELD-FUTURE", mediaType: "file", mediaName: "held.txt", scheduledAt: new Date(Date.now() + 60_000) });
  const reply = await chat(a).sendMessage({ ...group, content: "OLD-PUBLISHED-REPLY", replyToId: future.id });
  const due = await chat(a).sendMessage({ ...group, content: "PRIVATE-HELD-DUE https://example.test/not-published", scheduledAt: new Date(Date.now() + 60_000) });
  await db.message.update({ where: { id: due.id }, data: { scheduledAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 1_000) } });
  await chat(a).favoriteMessage({ messageId: future.id });
  await chat(a).favoriteMessage({ messageId: immediate.id });
  await chat(b).favoriteMessage({ messageId: publishedSchedule.id });
  assert.ok((await db.messageMeta.findUnique({ where: { messageId: publishedSchedule.id } }))?.publishedAt);
  assert.equal((await db.messageMeta.findUnique({ where: { messageId: due.id } }))?.publishedAt, null);
  assert.ok((await readChatPushRecipients(db, immediate.id, [b], new Date())).includes(b));
  const story = await db.story.create({ data: { userId: d, text: "Synthetic", expiresAt: new Date(Date.now() + 60_000) } });

  await db.$executeRaw`UPDATE "native_mls_creation_policy" SET enabled=true WHERE id='private-human'`;
  await db.$executeRaw`UPDATE "native_mls_existing_policy" SET state='frozen' WHERE id='private-human-v1'`;
  assert.deepEqual(await chat(a).nativeEncryptionPolicyStatus(), { birthRequired: true, existing: "frozen", privateMessagingRequired: false, registeredPrivateDevice: false, setupOwnerId: a });

  await t.test("global gap has no archive/composer, no new membership, no due publication, no queued push and no expired held cleanup", async () => {
    assert.equal((await db.conversation.findUniqueOrThrow({ where: { id: conversationId } })).plaintextWritesClosed, false);
    for (const id of [a, b]) {
      const row = await chat(id).getConversation(group);
      assert.equal(row.transport, "native-policy-required");
      assert.equal(row.nativePolicyConverted, false);
      assert.equal(row.plaintextWritesClosed, true);
      assert.equal(row.legacyArchiveVisible, false);
      assert.equal(row.lastMessage, null);
      assert.equal(row.lastMessageAt, null);
      assert.equal(row.unreadCount, 0);
      assert.equal((await chat(id).listConversations()).items.find(x => x.id === conversationId)?.transport, "native-policy-required");
      assert.deepEqual((await chat(id).messages(group)).items, []);
      assert.deepEqual((await chat(id).heldLegacySchedules(group)).items, []);
      assert.deepEqual((await chat(id).gallery({ ...group, kind: "links" })).items, []);
      assert.deepEqual((await chat(id).searchMessages({ query: "OLD-PUBLISHED" })).items, []);
      assert.deepEqual((await chat(id).listFavorites()).items, []);
      assert.deepEqual(await sync(id).syncState(group), { items: [] });
      await assert.rejects(chat(id).sendMessage({ ...group, content: "NO-PLAINTEXT" }));
      await assert.rejects(chat(id).typing(group));
      await assert.rejects(uploadRouter.createCaller(ctx(id)).createPresignedUpload({
        ...group, purpose: "chat", contentType: "image/png", size: 64,
      }), { code: "PRECONDITION_FAILED" });
    }
    await assert.rejects(chat(a).editMessage({ messageId: immediate.id, content: "no stale edit" }));
    await assert.rejects(chat(a).forwardMessage({ conversationId: channel.conversationId, messageId: immediate.id }));
    const pending = (await receive(c)).find(row => row.id === invitation.id);
    assert.equal(pending?.transport, "native-policy-required");
    assert.equal(pending?.nativePolicyConverted, false);
    assert.equal((await inbox(c).respond({ viewerId: c, id: invitation.id, action: "accept" })).conversationId, null);
    await assert.rejects(chat(c).joinByInvite({ token }));
    await assert.rejects(chat(a).addMembers({ ...group, userIds: [e] }));
    assert.equal(await db.conversationParticipant.findUnique({ where: { conversationId_userId: { ...group, userId: c } } }), null);
    assert.equal((await chat(d).createDm({ userId: a })).requestPending, true);
    await assert.rejects(chat(d).respondRequest({ conversationId: direct.conversationId, accept: true }));
    await assert.rejects(socialRouter.createCaller(ctx(a)).replyStory({ storyId: story.id, text: "no plain reply" }));
    assert.equal(await publishDueMessages(db), 0);
    assert.deepEqual(await readChatPushRecipients(db, immediate.id, [b], new Date()), []);
    await cleanupExpired(db);
    assert.ok(await db.message.findUnique({ where: { id: due.id } }), "held draft must survive old expiration");
    assert.equal((await db.messageMeta.findUnique({ where: { messageId: due.id } }))?.publishedAt, null);
    // Explicitly excluded channel remains ordinary, including its writer.
    assert.equal((await chat(a).getConversation(channel)).transport, "legacy");
    await chat(a).sendMessage({ conversationId: channel.conversationId, content: "Excluded channel stays ordinary" });
  });

  await t.test("converted archive proves publication at cutoff and sender-only held draft pagination", async () => {
    await convert(conversationId);
    const expected = [immediate.id, publishedSchedule.id, reply.id].sort();
    for (const id of [a, b]) {
      const row = await chat(id).getConversation(group);
      assert.equal(row.transport, "native-policy-required");
      assert.equal(row.nativePolicyConverted, true);
      assert.equal(row.legacyArchiveVisible, true);
      assert.equal(row.lastMessage?.content, "OLD-PUBLISHED-REPLY");
      const history = (await chat(id).messages(group)).items;
      assert.deepEqual(history.map(x => x.id).sort(), expected);
      assert.equal(history.find(x => x.id === reply.id)?.replyTo, null);
      const page = await chat(id).messages({ ...group, limit: 1 });
      assert.equal(page.items[0]?.id, reply.id);
      assert.ok(page.nextCursor);
      const next = await chat(id).messages({ ...group, cursor: page.nextCursor, limit: 2 });
      assert.deepEqual(next.items.map(x => x.id).sort(), [immediate.id, publishedSchedule.id].sort());
      assert.deepEqual((await chat(id).searchMessages({ query: "PRIVATE-HELD" })).items, []);
      assert.deepEqual((await chat(id).searchMessages({ ...group, query: "OLD-PUBLISHED" })).items.map(x => x.id).sort(), expected);
      assert.deepEqual((await chat(id).gallery({ ...group, kind: "links" })).items.map(x => x.id).sort(), [immediate.id, publishedSchedule.id].sort());
      assert.ok(!(await chat(id).listFavorites()).items.some(x => x.id === future.id));
      assert.ok((await chat(id).listFavorites()).items.some(x => x.id === (id === a ? immediate.id : publishedSchedule.id)));
    }
    assert.equal((await chat(b).getConversation(group)).unreadCount, 3);
    const heldPage = await chat(a).heldLegacySchedules({ ...group, limit: 1 });
    assert.equal(heldPage.items.length, 1);
    assert.ok(heldPage.nextCursor);
    const heldNext = await chat(a).heldLegacySchedules({ ...group, cursor: heldPage.nextCursor, limit: 1 });
    assert.deepEqual([...heldPage.items, ...heldNext.items].map(x => x.id).sort(), [future.id, due.id].sort());
    assert.ok([...heldPage.items, ...heldNext.items].every(row => row.senderId === a && !("mediaUrl" in row)));
    assert.equal([...heldPage.items, ...heldNext.items].find(row => row.id === future.id)?.mediaName, "held.txt");
    assert.deepEqual(await chat(b).heldLegacySchedules(group), { items: [], nextCursor: null });
    await assert.rejects(chat(a).sendMessage({ ...group, content: "no fallback after marker" }), { code: "PRECONDITION_FAILED" });
    await cleanupExpired(db);
    assert.ok(await db.message.findUnique({ where: { id: due.id } }), "persistently held draft must survive old expiration");
  });

  await t.test("new members, current blocks and pending old DM recipient honor the immutable cutoff audience", async () => {
    const pending = (await receive(c)).find(row => row.id === invitation.id);
    assert.equal(pending?.transport, "native-policy-required");
    assert.equal(pending?.nativePolicyConverted, true);
    assert.equal((await inbox(c).respond({ viewerId: c, id: invitation.id, action: "accept" })).conversationId, conversationId);
    const newcomer = await chat(c).getConversation(group);
    assert.equal(newcomer.legacyArchiveVisible, false);
    assert.equal(newcomer.lastMessage, null);
    assert.equal(newcomer.unreadCount, 0);
    assert.deepEqual((await chat(c).messages(group)).items, []);
    assert.deepEqual((await chat(c).searchMessages({ query: "OLD-PUBLISHED" })).items, []);
    assert.deepEqual((await chat(c).gallery({ ...group, kind: "links" })).items, []);
    assert.deepEqual((await chat(c).heldLegacySchedules(group)).items, []);
    await db.blockedUser.create({ data: { blockerId: a, blockedId: b } });
    assert.equal((await chat(b).getConversation(group)).legacyArchiveVisible, false);
    assert.deepEqual((await chat(b).messages(group)).items, []);
    assert.deepEqual((await chat(b).listFavorites()).items, []);
    assert.deepEqual((await chat(a).heldLegacySchedules(group)).items, []);
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: a, blockedId: b } } });
    assert.ok((await chat(a).heldLegacySchedules(group)).items.length);
    await chat(a).removeMember({ ...group, userId: b });
    await assert.rejects(chat(b).messages(group), { code: "FORBIDDEN" });
    await convert(direct.conversationId);
    assert.equal((await chat(d).getConversation({ conversationId: direct.conversationId })).legacyArchiveVisible, false);
    const pendingDM = await chat(d).createDm({ userId: a });
    assert.equal(pendingDM.requestPending, true);
    await chat(d).respondRequest({ conversationId: direct.conversationId, accept: true });
    assert.equal((await chat(d).getConversation({ conversationId: direct.conversationId })).legacyArchiveVisible, true);
    assert.equal((await chat(d).messages({ conversationId: direct.conversationId })).items[0]?.id, priorRequestMessage.id);
  });
});
