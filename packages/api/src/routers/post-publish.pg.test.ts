import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { postRouter } from "./post";

test("concurrent publishes, ack loss, edits and tombstones with real PostgreSQL", {
  skip: process.env.RUN_POST_PUBLISH_PG !== "1",
}, async (t) => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const authorId = randomUUID();
  const recipientId = randomUUID();
  const users = [authorId, recipientId].map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "test" + id.slice(0, 8),
  }));
  t.after(async () => {
    try {
      await db.postMetaSocial.deleteMany({ where: { authorId: { in: [authorId, recipientId] } } });
      await db.user.deleteMany({ where: { id: { in: [authorId, recipientId] } } });
      assert.equal(await db.postPublishReceipt.count({ where: { authorId } }), 0);
    } finally {
      await db.$disconnect();
    }
  });
  await db.user.createMany({ data: users });
  const caller = (id: string) => postRouter.createCaller({ db, session: { user: { id } } as never });
  const api = caller(authorId);
  const attempt = { authorId, key: randomUUID() };
  const input = {
    content: "@" + users[1]!.username + " Hello",
    meta: { visibility: "public" as const, spoiler: false },
    pollOptions: ["Yes", "No"],
    attempt,
  };
  const [first, ...others] = await Promise.all(Array.from({ length: 4 }, () => api.create(input)));
  assert.ok(first);
  const id = first.id as string;
  assert.ok(others.every(post => post.id === id));
  assert.equal(await db.post.count({ where: { authorId } }), 1);
  assert.equal(await db.postMetaSocial.count({ where: { authorId } }), 1);
  assert.equal(await db.pollOption.count({ where: { postId: id } }), 2);
  assert.equal(await db.postPublishReceipt.count({ where: { authorId } }), 1);
  const replay = await api.create({ ...input, content: "  " + input.content, imageAlt: null });
  assert.equal(replay.id, id);
  assert.equal(await db.notification.count({ where: { recipientId, postId: id } }), 1);
  await assert.rejects(api.create({ ...input, content: "Different" }), { code: "CONFLICT" });
  await assert.rejects(api.create({ ...input, meta: { visibility: "onlyMe" } }), { code: "CONFLICT" });
  await assert.rejects(api.create({ ...input, pollOptions: ["No", "Yes"] }), { code: "CONFLICT" });
  await assert.rejects(caller(recipientId).create(input), { code: "FORBIDDEN" });
  const independentlySent = await caller(recipientId).create({
    ...input, attempt: { ...attempt, authorId: recipientId },
  });
  assert.notEqual(independentlySent.id, id);
  await db.post.update({ where: { id }, data: { content: "Revised" } });
  await db.postMetaSocial.update({ where: { postId: id }, data: { visibility: "onlyMe" } });
  const changed = await api.create(input);
  assert.equal(changed.content, "Revised");
  assert.equal(changed.social.visibility, "onlyMe");
  await db.postModeration.create({ data: { postId: id, hiddenById: authorId } });
  await assert.rejects(api.create(input), { code: "NOT_FOUND" });
  await db.postModeration.delete({ where: { postId: id } });
  await db.post.update({ where: { id }, data: { deletedAt: new Date() } });
  await assert.rejects(api.create(input), { code: "NOT_FOUND" });
  await db.post.delete({ where: { id } });
  await assert.rejects(api.create(input), { code: "NOT_FOUND" });
  assert.equal(await db.post.count({ where: { authorId } }), 0);
  assert.equal(await db.postPublishReceipt.count({ where: { authorId, postId: null } }), 1);
  const intentional = await api.create({ ...input, attempt: { authorId, key: randomUUID() } });
  assert.notEqual(intentional.id, id);
});
