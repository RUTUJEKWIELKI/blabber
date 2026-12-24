import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "./chat";
import { etap1Router } from "./etap1";
import { groupInvitationsRouter } from "./group-invitations";
import { socialRouter } from "./social";
import { uniqueRouter } from "./unique";
import { uploadRouter } from "./upload";

/** One-way policy: run on a fresh isolated database and never alongside other
 * test suites using the same database. No real app/storage requests. */
test("new ordinary private conversations require the immutable native birth transport without legacy fallback", {
  skip: process.env.RUN_NATIVE_MLS_REQUIRED_API_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const owners = Array.from({ length: 10 }, () => randomUUID()) as
    [string, string, string, string, string, string, string, string, string, string];
  const [a, b, c, d, e, f, g, h, i, j] = owners;
  const username = (id: string) => "f" + id.slice(0, 8);
  const ctx = (id: string, local = true) => ({
    db, session: { user: { username: username(id), id } },
    nativePrivateChatRequired: local,
  }) as never;
  const chat = (id: string, local = true) => chatRouter.createCaller(ctx(id, local));
  const inbox = (id: string) => groupInvitationsRouter.createCaller(ctx(id));
  const receive = (id: string) => inbox(id).list({ viewerId: id });
  const respond = (id: string, requestId: string, action: "accept" | "decline") =>
    inbox(id).respond({ viewerId: id, id: requestId, action });
  const member = (conversationId: string, userId: string) =>
    db.conversationParticipant.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
  const policy = () => db.nativeMlsCreationPolicy.findUniqueOrThrow({ where: { id: "private-human" } });

  t.after(async () => {
    try {
      await db.$transaction(async tx => {
        await tx.storyInteraction.deleteMany({ where: { userId: { in: owners } } });
        await tx.messageMeta.deleteMany({ where: { senderId: { in: owners } } });
        await tx.project.deleteMany({ where: { ownerId: { in: owners } } });
        await tx.conversation.deleteMany({ where: { createdById: { in: owners } } });
        await tx.user.deleteMany({ where: { id: { in: owners } } });
      });
    } finally { await db.$disconnect(); }
  });

  assert.equal((await policy()).enabled, false, "fresh fixture only");
  await db.user.createMany({ data: owners.map(id => ({
    id, name: "Synthetic " + username(id), username: username(id),
    email: id + "@example.test", chatWhoCanInvite: "everyone",
    chatWhoCanMessage: id === b || id === c ? "nobody" : "everyone",
  })) });
  const old = await chat(a).createDm({ userId: h });
  assert.equal(old.transport, "legacy");
  const historic = await chat(a).sendMessage({ conversationId: old.conversationId, content: "OLD-HISTORY-CANARY" });
  await assert.rejects(chat(a).createDm({ userId: b, requireNative: true }), { code: "PRECONDITION_FAILED" });
  await assert.rejects(chat(a).createGroup({ name: "Requested secure", requireNative: true }), { code: "PRECONDITION_FAILED" });

  await db.$executeRaw`UPDATE "native_mls_creation_policy" SET enabled=true WHERE id='private-human'`;
  assert.equal((await policy()).enabled, true);
  assert.ok((await policy()).enabledAt);

  await t.test("policy on cannot downgrade because a local capability is absent; old threads are untouched", async () => {
    for (const attempt of [
      () => chat(a, false).createDm({ userId: b }),
      () => chat(a, false).createGroup({ name: "Unavailable native" }),
      () => chat(a, false).createGroup({ name: "Explicit unavailable", requireNative: true }),
    ]) await assert.rejects(attempt(), { code: "PRECONDITION_FAILED" });
    const oldReopened = await chat(a, false).createDm({ userId: h, requireNative: true });
    assert.equal(oldReopened.conversationId, old.conversationId);
    assert.equal(oldReopened.transport, "legacy");
    assert.equal((await chat(h).messages({ conversationId: old.conversationId })).items[0]?.id, historic.id);
    assert.equal((await chat(a).sendMessage({ conversationId: old.conversationId, content: "historic transport unchanged" })).content, "historic transport unchanged");
    await assert.rejects(db.conversation.create({ data: { type: "group", createdById: a, name: "Old raw writer" } }));
    const previous = process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = "true";
    try { await assert.rejects(chat(a).createGroup({ name: "Conflicting Matrix configuration" }), { code: "PRECONDITION_FAILED" }); }
    finally {
      if (previous === undefined) delete process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
      else process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = previous;
    }
  });

  await t.test("DM requests require explicit acceptance and never disclose a plaintext preview, including on an older caller", async () => {
    const required = await chat(a).createDm({ userId: b }); // Older clients omit requireNative.
    const conversationId = required.conversationId;
    assert.equal(required.transport, "native-required");
    assert.equal(required.requestPending, true);
    assert.ok(await db.nativeMlsRequired.findUnique({ where: { conversationId } }));
    assert.equal(await db.nativeMlsCutover.findUnique({ where: { conversationId } }), null);
    assert.equal((await member(conversationId, b))?.status, "request");
    const detail = await chat(a, false).getConversation({ conversationId });
    assert.equal(detail.transport, "native-required");
    assert.equal(detail.plaintextWritesClosed, true);
    assert.equal(detail.legacyArchiveVisible, false);
    assert.equal(detail.lastMessage, null);
    assert.equal(detail.lastMessageAt, null);
    assert.equal(detail.unreadCount, 0);
    const pending = (await chat(b).listRequests()).items.find(row => row.id === conversationId);
    assert.equal(pending?.transport, "native-required");
    assert.equal(pending?.myStatus, "request");
    assert.equal(pending?.lastMessage, null);
    const reopen = await chat(b).createDm({ userId: a, requireNative: true });
    assert.equal(reopen.conversationId, conversationId);
    assert.equal(reopen.transport, "native-required");
    assert.equal(reopen.requestPending, true);
    assert.equal((await member(conversationId, b))?.status, "request");
    for (const id of [a, b]) await assert.rejects(chat(id).sendMessage({ conversationId, content: "NO-PLAINTEXT" }), { code: "PRECONDITION_FAILED" });
    assert.equal((await chat(b).respondRequest({ conversationId, accept: true })).accepted, true);
    assert.equal((await member(conversationId, b))?.status, "active");
    assert.equal((await chat(b, false).getConversation({ conversationId })).transport, "native-required");
    assert.deepEqual((await chat(b).listRequests()).items.filter(row => row.id === conversationId), []);
    for (const id of [a, b]) {
      assert.deepEqual((await chat(id).messages({ conversationId })).items, []);
      assert.deepEqual((await chat(id).searchMessages({ conversationId, query: "NO-PLAINTEXT" })).items, []);
      assert.deepEqual((await chat(id).gallery({ conversationId, kind: "files" })).items, []);
      assert.deepEqual(await etap1Router.createCaller(ctx(id)).syncState({ conversationId }), { items: [] });
      await assert.rejects(uploadRouter.createCaller(ctx(id)).createPresignedUpload({
        purpose: "chat", conversationId, contentType: "image/png", size: 64,
      }), { code: "PRECONDITION_FAILED" });
      await assert.rejects(chat(id).sendMessage({ conversationId, content: "NO-PLAINTEXT" }), { code: "PRECONDITION_FAILED" });
      await assert.rejects(chat(id).typing({ conversationId }), { code: "PRECONDITION_FAILED" });
      await assert.rejects(chat(id).startCall({ conversationId, kind: "audio" }), { code: "PRECONDITION_FAILED" });
      await assert.rejects(chat(id).forwardMessage({ conversationId, messageId: historic.id }));
    }
    await assert.rejects(db.message.create({ data: { conversationId, senderId: a, content: "raw legacy" } }));
    assert.equal(await db.message.count({ where: { conversationId } }), 0);
  });

  await t.test("a declined required DM never silently reopens", async () => {
    const declined = await chat(a).createDm({ userId: c });
    await chat(c).respondRequest({ conversationId: declined.conversationId, accept: false });
    assert.equal((await member(declined.conversationId, c))?.status, "left");
    await assert.rejects(chat(c).createDm({ userId: a, requireNative: true }), { code: "FORBIDDEN" });
    const reopenedBySender = await chat(a, false).createDm({ userId: c });
    assert.equal(reopenedBySender.conversationId, declined.conversationId);
    assert.equal(reopenedBySender.transport, "native-required");
    assert.equal((await member(declined.conversationId, c))?.status, "left");
  });

  await t.test("private group creation, invitation reservation and explicit acceptance all share the required native cap", async () => {
    await assert.rejects(chat(a).createGroup({ name: "Over capacity", memberIds: [b, c, d, e], requireNative: true }), { code: "PRECONDITION_FAILED" });
    const required = await chat(a).createGroup({ name: "Protected group", memberIds: [b, c, d], requireNative: true });
    const conversationId = required.conversationId;
    assert.equal(required.transport, "native-required");
    assert.equal(await db.conversationParticipant.count({ where: { conversationId, status: "active" } }), 1);
    const [br, cr, dr] = await Promise.all([b, c, d].map(async id => {
      const row = (await receive(id)).find(invite => invite.name === "Protected group");
      assert.ok(row);
      assert.equal(row.transport, "native-required");
      return row;
    }));
    assert.ok(br && cr && dr);
    await assert.rejects(chat(b).messages({ conversationId }), { code: "FORBIDDEN" });
    await chat(a).addMembers({ conversationId, userIds: [e] });
    assert.ok(!(await receive(e)).some(row => row.name === "Protected group"));
    const { token } = await chat(a).createInvite({ conversationId });
    await assert.rejects(chat(e).joinByInvite({ token }), { code: "PRECONDITION_FAILED" });
    assert.equal((await respond(b, br.id, "accept")).conversationId, conversationId);
    await respond(c, cr.id, "decline");
    await db.blockedUser.create({ data: { blockerId: a, blockedId: e } });
    await assert.rejects(chat(e).joinByInvite({ token }), { code: "FORBIDDEN" });
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: a, blockedId: e } } });
    assert.equal((await chat(e).joinByInvite({ token })).conversationId, conversationId);
    assert.equal((await respond(d, dr.id, "accept")).conversationId, conversationId);
    assert.equal(await db.conversationParticipant.count({ where: { conversationId, status: "active" } }), 4);
    await assert.rejects(chat(f).joinByInvite({ token }), { code: "PRECONDITION_FAILED" });
    await assert.rejects(chat(a).setRole({ conversationId, userId: b, role: "subscriber" }), { code: "PRECONDITION_FAILED" });
    await assert.rejects(chat(a).updateConversation({ conversationId, announcement: "no legacy announcement" }), { code: "PRECONDITION_FAILED" });
    await chat(a).updateConversation({ conversationId, description: "Visible group metadata" });
    assert.equal((await chat(d, false).getConversation({ conversationId })).description, "Visible group metadata");
    assert.deepEqual((await chat(e).messages({ conversationId })).items, []);
    assert.equal(await db.message.count({ where: { conversationId } }), 0);
  });

  await t.test("story replies cannot create a new plaintext DM; Space, project and channel stay outside required policy", async () => {
    const story = await db.story.create({ data: { userId: g, text: "Synthetic", expiresAt: new Date(Date.now() + 60_000) } });
    const social = socialRouter.createCaller(ctx(a));
    await assert.rejects(social.replyStory({ storyId: story.id, text: "no new plaintext" }), { code: "PRECONDITION_FAILED" });
    await assert.rejects(social.reactStory({ storyId: story.id, emoji: "👍" }), { code: "PRECONDITION_FAILED" });
    assert.equal(await db.storyInteraction.count({ where: { userId: a, storyId: story.id } }), 0);
    assert.equal(await db.conversation.count({ where: { type: "dm", AND: [
      { participants: { some: { userId: a } } }, { participants: { some: { userId: g } } },
    ] } }), 0);
    const oldStory = await db.story.create({ data: { userId: h, text: "Synthetic old peer", expiresAt: new Date(Date.now() + 60_000) } });
    assert.equal((await social.replyStory({ storyId: oldStory.id, text: "old thread still works" })).conversationId, old.conversationId);
    const space = await db.space.create({ data: { name: "Synthetic Space", ownerId: i } });
    const spaceGroup = await chat(i, false).createGroup({ name: "Space group", spaceId: space.id });
    assert.equal(spaceGroup.transport, "legacy");
    await assert.rejects(chat(i).createGroup({ name: "Unsupported requested Space", spaceId: space.id, requireNative: true }), { code: "PRECONDITION_FAILED" });
    const channel = await chat(j, false).createChannel({ name: "Synthetic channel", isPublic: false });
    assert.equal((await chat(j).getConversation(channel)).transport, "legacy");
    const project = await db.project.create({ data: { title: "Synthetic Project", ownerId: j, members: { create: { userId: j, role: "owner" } } } });
    const projectChat = await uniqueRouter.createCaller(ctx(j, false)).ensureProjectChat({ projectId: project.id });
    assert.equal((await chat(j).getConversation({ conversationId: projectChat.conversationId })).transport, "legacy");
    for (const id of [spaceGroup.conversationId, channel.conversationId, projectChat.conversationId]) {
      assert.equal(await db.nativeMlsRequired.findUnique({ where: { conversationId: id } }), null);
    }
  });
});
