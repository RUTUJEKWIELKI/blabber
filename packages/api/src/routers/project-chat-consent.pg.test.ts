import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { uniqueRouter } from "./unique";

test("project membership never silently enrolls anyone in its chat", {
  skip: process.env.RUN_CHAT_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const owner = randomUUID(), a = randomUUID(), b = randomUUID(), applicant = randomUUID(), outsider = randomUUID();
  const ids = [owner, a, b, applicant, outsider];
  const projectId = randomUUID();
  const caller = (id: string) => uniqueRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  const open = (id: string) => caller(id).ensureProjectChat({ projectId });
  t.after(async () => {
    try {
      await db.uniqueNotification.deleteMany({ where: { userId: { in: ids } } });
      await db.project.deleteMany({ where: { id: projectId } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "test" + id.slice(0, 8),
  })) });
  await db.project.create({ data: {
    id: projectId, title: "Test Project", ownerId: owner,
    members: { create: [owner, a, b].map(userId => ({ userId, role: userId === owner ? "owner" : "member" })) },
  } });
  await assert.rejects(open(outsider), { code: "FORBIDDEN" });
  const first = await Promise.all([open(a), open(a)]);
  const conversationId = first[0]!.conversationId;
  assert.equal(new Set(first.map(result => result.conversationId)).size, 1);
  assert.equal(first.filter(result => result.created).length, 1);
  const member = (userId: string) => db.conversationParticipant.findUnique({ where: {
    conversationId_userId: { conversationId, userId },
  } });
  assert.equal((await member(a))?.role, "member");
  assert.equal(await member(owner), null, "even an absent project owner must not be subscribed silently");
  assert.equal(await member(b), null);

  const request = await caller(applicant).applyToProject({ projectId, message: "I would like to join" });
  await caller(owner).reviewApplication({ applicationId: request.id, decision: "accepted" });
  assert.equal(await member(applicant), null, "accepting a project application only grants project membership");
  for (const [blockerId, blockedId] of [[a, applicant], [applicant, a]] as const) {
    await db.blockedUser.create({ data: { blockerId, blockedId } });
    await assert.rejects(open(applicant), { code: "FORBIDDEN" });
    assert.equal(await member(applicant), null);
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId, blockedId } } });
  }

  await open(owner);
  assert.equal((await member(owner))?.role, "owner");
  await open(applicant);
  assert.equal((await member(applicant))?.status, "active");
  await caller(applicant).leaveProject({ projectId });
  assert.equal((await member(applicant))?.status, "left");
  await assert.rejects(open(applicant), { code: "FORBIDDEN" });
  await open(b);
  await db.conversationParticipant.update({ where: { conversationId_userId: { conversationId, userId: b } }, data: { status: "removed" } });
  await open(owner);
  await assert.rejects(open(b), { code: "FORBIDDEN" });
  await caller(b).leaveProject({ projectId });
  assert.equal((await member(b))?.status, "removed", "leaving does not undo a chat ban");
  await caller(owner).removeMember({ projectId, userId: a });
  assert.equal((await member(a))?.status, "removed");
  await assert.rejects(open(a), { code: "FORBIDDEN" });
});
