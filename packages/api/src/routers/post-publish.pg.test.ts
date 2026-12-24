import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { beta5Router } from "./beta5";
import { postRouter } from "./post";
import { socialRouter } from "./social";

function localDatabase() {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  return createPrismaClient({ DATABASE_URL: target.toString() });
}

test("concurrent publishes, ack loss, edits and tombstones with real PostgreSQL", {
  skip: process.env.RUN_POST_PUBLISH_PG !== "1",
}, async (t) => {
  const db = localDatabase();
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
  const caller = (id: string) => postRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } as never });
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
  assert.equal(first.likeCount, 0);
  assert.equal(first.replyCount, 0);
  assert.equal(first.quoteCount, 0);
  assert.equal(first.repostCount, 0);
  assert.deepEqual(first.poll?.options.map((option: { label: string; votes: number }) => [option.label, option.votes]), [["Yes", 0], ["No", 0]]);
  assert.equal(first.author.id, authorId);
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

test("post mutations preserve newer writes and a single profile pin in PostgreSQL", {
  skip: process.env.RUN_POST_PUBLISH_PG !== "1",
}, async (t) => {
  const db = localDatabase();
  const authorId = randomUUID();
  const session = { user: { username: "fixture_user", id: authorId } } as never;
  const api = postRouter.createCaller({ db, session });
  t.after(async () => {
    try {
      await db.postMetaSocial.deleteMany({ where: { authorId } });
      await db.user.deleteMany({ where: { id: authorId } });
    } finally {
      await db.$disconnect();
    }
  });
  await db.user.create({ data: {
    id: authorId, name: "Synthetic", email: authorId + "@example.test", username: "test" + authorId.slice(0, 8),
  } });
  const makePost = (content: string) => api.create({ content, meta: { visibility: "public" } });

  // Pause one caller immediately after reading a row and let another
  // request commit. No sleeps, mocked database responses or lost races.
  function interleave(id: string, commit: () => Promise<unknown>, onContent = false) {
    let once = true;
    const client = db.$extends({ query: { post: {
      async findUnique({ args, query }) {
        const row = await query(args);
        if (once && args.where.id === id && (!onContent || args.select?.content)) {
          once = false;
          await commit();
        }
        return row;
      },
    } } });
    return postRouter.createCaller({ db: client as unknown as typeof db, session });
  }

  await t.test("a duplicate delete leaves the first trash timestamp untouched", async () => {
    const { id } = await makePost("Move to trash");
    let first = "";
    const slow = interleave(id, async () => { first = (await api.delete({ id })).deletedAt; });
    await assert.rejects(slow.delete({ id }), { code: "CONFLICT" });
    assert.equal((await db.post.findUniqueOrThrow({ where: { id } })).deletedAt?.toISOString(), first);
  });

  await t.test("permanent deletion cannot remove a post restored in another tab", async () => {
    const { id } = await makePost("Keep this post");
    await api.delete({ id });
    const slow = interleave(id, () => api.restore({ id }));
    await assert.rejects(slow.deleteForever({ id }), { code: "CONFLICT" });
    assert.equal((await db.post.findUniqueOrThrow({ where: { id } })).deletedAt, null);
  });

  await t.test("restore cannot undo a new trash cycle", async () => {
    const { id } = await makePost("Trash twice");
    await db.post.update({ where: { id }, data: { deletedAt: new Date("2020-01-01") } });
    const slow = interleave(id, async () => {
      await api.restore({ id });
      await api.delete({ id });
    });
    await assert.rejects(slow.restore({ id }), { code: "CONFLICT" });
    assert.ok((await db.post.findUniqueOrThrow({ where: { id } })).deletedAt);
    await api.deleteForever({ id });
    assert.equal(await db.post.findUnique({ where: { id } }), null);
  });

  await t.test("an overlapping edit cannot overwrite a committed revision or corrupt history", async () => {
    const { id } = await makePost("Original");
    const slow = interleave(id, () => api.update({ id, content: "Committed" }), true);
    await assert.rejects(slow.update({ id, content: "Stale edit" }), { code: "CONFLICT" });
    assert.equal((await db.post.findUniqueOrThrow({ where: { id } })).content, "Committed");
    await api.update({ id, content: "Reviewed edit" });
    assert.deepEqual((await api.editHistory({ id })).map(row => row.content), ["Committed", "Original"]);
  });

  await t.test("history diffs compare the latest twenty edits with their actual successors", async () => {
    const { id } = await makePost("Revision 23");
    await db.postEditHistory.createMany({ data: Array.from({ length: 23 }, (_, index) => ({
      postId: id, content: "Revision " + index, createdAt: new Date(1_700_000_000_000 + index),
    })) });
    const social = socialRouter.createCaller({ db, session });
    const { items } = await social.editHistoryDiff({ postId: id });
    assert.equal(items.length, 20);
    for (const [index, edit] of items.entries()) {
      assert.equal(edit.before, "Revision " + (22 - index));
      assert.equal(edit.after, "Revision " + (23 - index));
    }
  });

  await t.test("gallery order and its cover commit together or not at all", async () => {
    const gallery = ["https://example.test/first.png", "https://example.test/second.png"];
    const { id: postId } = await api.create({
      content: "Gallery", imageUrl: gallery[0], meta: { visibility: "public", gallery },
    });
    const check = async (expected: string[]) => {
      const row = await db.post.findUniqueOrThrow({ where: { id: postId } });
      const meta = await db.postMetaSocial.findUniqueOrThrow({ where: { postId } });
      assert.equal(row.imageUrl, expected[0]);
      assert.deepEqual(meta.gallery, expected);
    };
    const failing = db.$extends({ query: { post: {
      async update() { throw new Error("Cover write failed"); },
    } } });
    const input = { postId, urls: gallery.toReversed() };
    const broken = beta5Router.createCaller({ db: failing as unknown as typeof db, session });
    await assert.rejects(broken.mediaReorderGallery(input), /Cover write failed/);
    await check(gallery);
    const media = beta5Router.createCaller({ db, session });
    await assert.rejects(media.mediaReorderGallery({ postId, urls: gallery.slice(1) }), { code: "BAD_REQUEST" });
    await media.mediaReorderGallery(input);
    await check(input.urls);
  });

  await t.test("parallel pins on different posts leave exactly one pin", async () => {
    const rows = await Promise.all(["One", "Two", "Three", "Four"].map(makePost));
    await Promise.all(rows.map(({ id }) => api.togglePin({ id })));
    const pins = await db.post.findMany({ where: { authorId, pinnedAt: { not: null } } });
    assert.equal(pins.length, 1);
    assert.deepEqual(await api.togglePin({ id: pins[0]!.id }), { pinned: false });
    assert.equal(await db.post.count({ where: { authorId, pinnedAt: { not: null } } }), 0);
  });
});

test("explicit like and unlike are safe to replay after a lost response", {
  skip: process.env.RUN_POST_PUBLISH_PG !== "1",
}, async t => {
  const db = localDatabase(), id = randomUUID();
  t.after(async () => {
    try {
      await db.postMetaSocial.deleteMany({ where: { authorId: id } });
      await db.user.deleteMany({ where: { id } });
    } finally { await db.$disconnect(); }
  });
  const username = "test" + id.slice(0, 8);
  await db.user.create({ data: { id, username, name: "Synthetic", email: id + "@example.test" } });
  const api = postRouter.createCaller({ db, session: { user: { username, id } } as never });
  const post = await api.create({ content: "Ordinary post", meta: { visibility: "public" } });
  for (const liked of [true, false]) {
    const states = await Promise.all([0, 1, 2].map(() => api.toggleLike({ id: post.id, liked })));
    assert.ok(states.every(state => state.liked === liked && state.likeCount === Number(liked)));
  }
});
