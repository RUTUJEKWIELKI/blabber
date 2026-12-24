import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { accountRouter } from "./account";
import { chatRouter } from "./chat";
import { groupInvitationsRouter } from "./group-invitations";

test("group and channel invitations require live recipient consent on PostgreSQL", {
  skip: process.env.RUN_CHAT_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const ids = Array.from({ length: 10 }, () => randomUUID());
  const [owner, user, other, mod, blockedPeer, requester] = ids as [string,string,string,string,string,string,...string[]];
  const ctx = (id: string) => ({ db, session: { user: { username: "fixture_user", id } } } as never);
  const chat = (id: string) => chatRouter.createCaller(ctx(id));
  const inbox = (id: string) => groupInvitationsRouter.createCaller(ctx(id));
  const list = (id: string) => inbox(id).list({ viewerId: id });
  const respond = (who: string, id: string, action: "accept" | "decline") =>
    inbox(who).respond({ viewerId: who, id, action });
  const setPolicy = (id: string, value: string) => db.user.update({ where: { id }, data: { chatWhoCanInvite: value } });
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: ids } } }); }
    finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test" })) });
  const group = { conversationId: (await chat(owner).createGroup({ name: "Test group", memberIds: [user] })).conversationId };
  const invite = (who: string, recipients: string[]) => chat(who).addMembers({ ...group, userIds: recipients });
  const membership = (id: string) => db.conversationParticipant.findUnique({ where: {
    conversationId_userId: { ...group, userId: id },
  } });
  await t.test("mutual follows are the default, one-way follows do not qualify", async () => {
    assert.equal((await list(user)).length, 0);
    await db.follow.create({ data: { followerId: owner, followingId: user } });
    await invite(owner, [user]);
    assert.equal((await list(user)).length, 0);
    await db.follow.create({ data: { followerId: user, followingId: owner } });
    await Promise.all([invite(owner, [user]), invite(owner, [user])]);
    assert.equal((await list(user)).length, 1);
    assert.equal(await membership(user), null);
  });
  await t.test("only the recipient can list or accept, and no content or private metadata is projected", async () => {
    const [request] = await list(user);
    assert.deepEqual(Object.keys(request!).sort(), ["id","type","name","inviterName","inviterUsername","expiresAt","transport","nativePolicyConverted"].sort());
    await assert.rejects(inbox(other).list({ viewerId: user }), { code: "FORBIDDEN" });
    await assert.rejects(inbox(other).respond({ viewerId: user, id: request!.id, action: "accept" }), { code: "FORBIDDEN" });
    assert.equal((await respond(other, request!.id, "accept")).conversationId, null);
    await assert.rejects(chat(user).messages(group), { code: "FORBIDDEN" });
    const results = await Promise.all([respond(user, request!.id, "accept"), respond(user, request!.id, "accept")]);
    assert.equal(results.filter(row => row.conversationId === group.conversationId).length, 1);
    assert.equal((await membership(user))?.role, "member");
    assert.deepEqual(await list(user), []);
  });
  await t.test("withdrawn authority or a new block closes stale requests without membership", async () => {
    await db.conversationParticipant.create({ data: { ...group, userId: mod, role: "moderator" } });
    await setPolicy(other, "everyone");
    await invite(mod, [other]);
    const [request] = await list(other);
    assert.ok(request);
    await db.conversationParticipant.updateMany({ where: { ...group, userId: mod }, data: { role: "member" } });
    assert.deepEqual(await list(other), []);
    assert.deepEqual(await respond(other, request.id, "accept"), { conversationId: null });
    assert.equal(await membership(other), null);
    await setPolicy(blockedPeer, "everyone");
    await invite(owner, [blockedPeer]);
    const [before] = await list(blockedPeer);
    assert.ok(before);
    await db.blockedUser.create({ data: { blockerId: user, blockedId: blockedPeer } });
    assert.deepEqual(await list(blockedPeer), []);
    assert.deepEqual(await respond(blockedPeer, before.id, "accept"), { conversationId: null });
    assert.equal(await membership(blockedPeer), null);
  });
  await t.test("nobody forbids sending; decline is sticky across new sends by the group", async () => {
    await setPolicy(requester, "nobody");
    await invite(owner, [requester]);
    assert.deepEqual(await list(requester), []);
    await setPolicy(requester, "everyone");
    await invite(owner, [requester]);
    const [request] = await list(requester);
    await respond(requester, request!.id, "decline");
    await invite(owner, [requester]);
    assert.deepEqual(await list(requester), []);
    assert.equal(await membership(requester), null);
  });
  await t.test("privacy changes discard pending invitations without dropping active membership", async () => {
    const recipient = ids[6]!;
    const preferences = accountRouter.createCaller(ctx(recipient));
    const setAudience = (audience: "everyone" | "mutuals" | "nobody") =>
      preferences.setGroupInvitePreference({ userId: recipient, audience });
    const room = { conversationId: (await chat(owner).createGroup({ name: "Privacy check" })).conversationId };
    const request = () => chat(owner).addMembers({ ...room, userIds: [recipient] });
    await setAudience("everyone");
    await request();
    const [pending] = await list(recipient);
    assert.ok(pending);
    await Promise.all([request(), setAudience("nobody")]);
    await setAudience("everyone");
    assert.deepEqual(await list(recipient), []);
    assert.deepEqual(await respond(recipient, pending.id, "accept"), { conversationId: null });
    assert.equal(await db.conversationParticipant.findUnique({ where: {
      conversationId_userId: { ...room, userId: recipient },
    } }), null);

    const joined = accountRouter.createCaller(ctx(user));
    await joined.setGroupInvitePreference({ userId: user, audience: "nobody" });
    assert.equal((await membership(user))?.status, "active");
  });
  await t.test("closed channels grant subscriber only after explicit acceptance; expired requests cannot grant access", async () => {
    const channel = await chat(owner).createChannel({ name: "Private channel", isPublic: false });
    await chat(owner).addMembers({ ...channel, userIds: [other, requester] });
    const [valid] = await list(other), [expired] = await list(requester);
    assert.ok(valid && expired);
    await db.conversationJoinRequest.update({ where: { id: expired.id }, data: {
      createdAt: new Date("2020-01-01T00:00:00Z"), expiresAt: new Date("2020-01-08T00:00:00Z"),
    } });
    assert.deepEqual(await respond(requester, expired.id, "accept"), { conversationId: null });
    assert.equal((await respond(other, valid.id, "accept")).conversationId, channel.conversationId);
    assert.equal((await db.conversationParticipant.findUniqueOrThrow({ where: { conversationId_userId: {
      ...channel, userId: other,
    } } })).role, "subscriber");
  });
});
