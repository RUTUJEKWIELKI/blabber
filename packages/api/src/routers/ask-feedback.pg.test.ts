import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { socialRouter } from "./social";

test("Ask: public queue, real concurrent selections, muted delivery and receipt cascade", {
  skip: process.env.RUN_POST_PUBLISH_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const owner = randomUUID(), helper = randomUUID(), other = randomUUID();
  const ids = [owner, helper, other];
  const context = (id: string) => ({ db, session: { user: { username: "fixture_user", id } } } as never);
  const asker = socialRouter.createCaller(context(owner));
  const reader = socialRouter.createCaller(context(other));
  const inbox = notificationRouter.createCaller(context(helper));
  const questionId = randomUUID(), answerId = randomUUID(), ownReply = randomUUID();
  const mutedId = randomUUID(), mutedReply = randomUUID();
  t.after(async () => {
    try {
      await db.threadMute.deleteMany({ where: { userId: { in: ids } } });
      await db.postMetaSocial.deleteMany({ where: { authorId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
      assert.equal(await db.askFeedbackReceipt.count({ where: { postId: { in: [questionId, mutedId] } } }), 0);
    } finally { await db.$disconnect(); }
  });

  await db.user.createMany({ data: ids.map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "test" + id.slice(0, 8),
  })) });
  const rows = [
    { id: questionId, authorId: owner, parentId: null, content: "#Ask How can I improve this?" },
    { id: answerId, authorId: helper, parentId: questionId, content: "Try a larger sample size." },
    { id: ownReply, authorId: owner, parentId: questionId, content: "More context" },
    { id: mutedId, authorId: owner, parentId: null, content: "#ask How about this?" },
    { id: mutedReply, authorId: helper, parentId: mutedId, content: "Another answer" },
  ];
  await db.post.createMany({ data: rows });
  await db.postMetaSocial.createMany({ data: rows.map(row => ({ postId: row.id, authorId: row.authorId })) });
  const queued = async () => (await reader.askFeedback({ mode: "respond" })).items.some(q => q.id === questionId);
  const mine = async () => (await asker.askFeedback({ mode: "mine" })).items.find(q => q.id === questionId);
  const notifications = () => inbox.list({ type: "HELPFUL", limit: 10 });
  const input = { postId: questionId, replyId: answerId };
  assert.equal(await queued(), true, "unresolved questions can already have replies");
  assert.ok(await mine());
  await assert.rejects(reader.pinBestReply(input), { code: "FORBIDDEN" });
  await assert.rejects(asker.pinBestReply({ ...input, replyId: ownReply }), { code: "BAD_REQUEST" });
  await assert.rejects(asker.pinBestReply({ ...input, replyId: mutedReply }), { code: "BAD_REQUEST" });

  await Promise.all([asker.pinBestReply(input), asker.pinBestReply(input)]);
  assert.equal(await queued(), false);
  assert.equal(await mine(), undefined);
  const detail = await postRouter.createCaller(context(owner)).byId({ id: questionId });
  assert.equal(detail.replies[0]?.id, answerId);
  assert.equal(detail.replies[0]?.isAskReply, true);
  assert.equal(detail.replies[0]?.isBestReply, true);
  const events = await notifications();
  assert.equal(events.items.length, 1);
  assert.equal(events.items[0]?.post?.id, answerId);
  assert.equal(events.items[0]?.actor.id, owner);

  await db.blockedUser.create({ data: { blockerId: helper, blockedId: owner } });
  assert.equal((await notifications()).items.length, 0, "recheck policy at read time");
  await assert.rejects(asker.pinBestReply(input), { code: "BAD_REQUEST" });
  assert.equal((await mine())?.staleSelection, true);
  assert.equal(await queued(), false, "a masked selection should not relist a resolved question");
  await db.blockedUser.deleteMany({ where: { blockerId: helper } });
  await asker.pinBestReply({ postId: questionId, replyId: null });
  assert.equal(await queued(), true);
  await asker.pinBestReply(input);
  assert.equal((await notifications()).items.length, 1, "reopening is not a new notification");

  await db.threadMute.create({ data: { userId: helper, threadKey: mutedId } });
  await asker.pinBestReply({ postId: mutedId, replyId: mutedReply });
  await db.threadMute.deleteMany({ where: { userId: helper } });
  await asker.pinBestReply({ postId: mutedId, replyId: mutedReply });
  assert.equal((await notifications()).items.length, 1, "suppression consumes the one opportunity");
});
