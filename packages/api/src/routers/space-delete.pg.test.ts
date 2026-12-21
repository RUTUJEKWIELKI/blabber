import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { extrasRouter } from "./extras";

test("deleting a confirmed space exactly once preserves its groups, channels, memberships and history", {
  skip: process.env.RUN_CHAT_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const ownerId = randomUUID(), memberId = randomUUID();
  const api = (id: string) => extrasRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } }); }
    finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: [ownerId, memberId].map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "s" + id.replaceAll("-", "").slice(0, 15),
  })) });
  const space = await api(ownerId).createSpace({ name: "Garden club" });
  const other = await api(ownerId).createSpace({ name: "Garden club" });
  const ids = await Promise.all(["group", "channel"].map(async type => {
    const room = await db.conversation.create({ data: {
      type, spaceId: space.id, name: type, createdById: ownerId, isPublic: type === "channel",
      participants: { create: { userId: memberId, role: "admin" } },
      messages: { create: { senderId: memberId, content: "Still here" } },
    } });
    return room.id;
  }));
  await db.space.update({ where: { id: space.id }, data: { pinnedConversationId: ids[0]!, rules: "Be kind" } });
  const input = { spaceId: space.id, confirmation: space.name };
  await assert.rejects(api(memberId).deleteSpace(input), { code: "NOT_FOUND" });
  await assert.rejects(api(ownerId).deleteSpace({ ...input, confirmation: space.name.toUpperCase() }), { code: "BAD_REQUEST" });
  assert.equal(await db.conversation.count({ where: { spaceId: space.id } }), 2);
  const responses = await Promise.allSettled([api(ownerId).deleteSpace(input), api(ownerId).deleteSpace(input)]);
  assert.equal(responses.filter(r => r.status === "fulfilled" && r.value.ok).length, 1);
  assert.equal(responses.filter(r => r.status === "rejected" && r.reason.code === "NOT_FOUND").length, 1);
  assert.equal(await db.space.findUnique({ where: { id: space.id } }), null);
  assert.ok(await db.space.findUnique({ where: { id: other.id } }), "same-name unrelated space survives");
  for (const id of ids) {
    const room = await db.conversation.findUniqueOrThrow({ where: { id }, include: { messages: true, participants: true } });
    assert.equal(room.spaceId, null);
    assert.equal(room.isPublic, room.type === "channel");
    assert.deepEqual(room.messages.map(m => m.content), ["Still here"]);
    assert.deepEqual(room.participants.map(p => [p.userId, p.role, p.status]), [[memberId, "admin", "active"]]);
  }
});
