import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { Redis } from "ioredis";

import { postRouter } from "../routers/post";
import { saveFeedPreferences } from "./feed-preferences";
import { createLocalForYouRouter } from "./for-you-local";
import { readForYouSeed } from "./for-you-postgres";

test("local PostgreSQL + Redis: a second caller rechecks policy, embeds and preferences without changing rank", {
  skip: process.env.RUN_FOR_YOU_PG !== "1" || process.env.RUN_FOR_YOU_REDIS !== "1",
}, async (t) => {
  const target = new URL(process.env.REDIS_URL ?? "");
  assert.equal(target.protocol, "redis:");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.search, "");
  const redis = new Redis(target.toString(), {
    lazyConnect: true, retryStrategy: () => null, enableOfflineQueue: false, maxRetriesPerRequest: 0,
    commandTimeout: 250, connectTimeout: 500,
  });
  const second = redis.duplicate();
  const secret = randomBytes(32);
  // Construction checks the PostgreSQL target and CI opt-ins before I/O.
  const a = createLocalForYouRouter(redis, secret);
  const b = createLocalForYouRouter(second, secret);
  const db = createPrismaClient({ DATABASE_URL: process.env.DATABASE_URL! });
  const prefix = randomUUID();
  const viewer = prefix + "-viewer";
  const author = (i: number) => prefix + "-author-" + i;
  const post = (i: number) => prefix + "-post-" + i;
  const positions = Array.from({ length: 45 }, (_, i) => i);
  const users = [viewer, ...positions.map(author)];
  t.after(async () => {
    redis.disconnect();
    second.disconnect();
    try {
      await db.postMetaSocial.deleteMany({ where: { authorId: { in: users } } });
      await db.accountState.deleteMany({ where: { userId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await db.$disconnect();
    }
  });
  await Promise.all([redis.connect(), second.connect()]);
  const now = new Date();
  const ago = (ms: number) => new Date(+now - ms);
  await db.user.createMany({ data: users.map((id) => ({
    id, name: id, email: id + "@example.test", createdAt: ago(40 * 86_400_000),
  })) });
  await db.post.createMany({ data: positions.map((i) => ({
    id: post(i), authorId: author(i), content: "Topic #gaming " + i,
    createdAt: ago((i + 1) * 1_000), quotedPostId: i === 31 ? post(20) : null,
  })) });
  await db.postMetaSocial.createMany({ data: positions.map((i) => ({
    postId: post(i), authorId: author(i), visibility: "public",
    language: i === 0 ? "pl" : i === 44 ? "de" : null,
  })) });
  const prefs = await saveFeedPreferences(db, viewer, { languages: ["pl"], more: ["gaming"], less: [], revision: "none" });
  assert.ok(prefs);
  const seed = await readForYouSeed(db, viewer, now, true);
  assert.deepEqual(seed.ranked.map(({ id }) => id), positions.slice(0, 44).map(post));
  assert.ok(seed.ranked[0]!.score <= 0.30 && seed.ranked[1]!.score <= 0.27, "no double boost for More");

  const context = (id: string) => ({ db, session: { user: { username: "fixture_user", id } } } as never);
  const first = await a.createCaller(context(viewer)).list({});
  assert.deepEqual(first.items.map((row) => row.id), positions.slice(0, 20).map(post));
  const cursor = first.nextCursor;
  assert.ok(cursor);
  const other = b.createCaller(context(author(1)));
  const caller = b.createCaller(context(viewer));
  await assert.rejects(other.list({ cursor }), { code: "BAD_REQUEST" });
  await assert.rejects(caller.list({ cursor: post(19) }), { code: "BAD_REQUEST" });
  await assert.rejects(postRouter.createCaller(context(viewer)).list({ sort: "recommended", cursor }), { code: "BAD_REQUEST" });

  await db.$transaction([
    db.post.create({ data: { id: post(99), authorId: author(0), content: "New #gaming" } }),
    db.postMetaSocial.create({ data: { postId: post(99), authorId: author(0), visibility: "public" } }),
    db.postMetaSocial.update({ where: { postId: post(20) }, data: { visibility: "onlyMe" } }),
    db.hiddenPost.create({ data: { userId: viewer, postId: post(21) } }),
    db.user.update({ where: { id: author(22) }, data: { suspendedUntil: new Date(+now + 86_400_000) } }),
    db.blockedUser.create({ data: { blockerId: author(23), blockedId: viewer } }),
    db.mutedUser.create({ data: { muterId: viewer, mutedId: author(24) } }),
    db.post.update({ where: { id: post(25) }, data: { deletedAt: now } }),
    db.post.update({ where: { id: post(26) }, data: { scheduledAt: ago(1_000) } }),
    db.postMetaSocial.update({ where: { postId: post(27) }, data: { spoiler: true } }),
    db.postMetaSocial.update({ where: { postId: post(28) }, data: { language: "de" } }),
    db.blockedUser.create({ data: { blockerId: viewer, blockedId: author(29) } }),
    db.follow.create({ data: { followerId: viewer, followingId: author(30) } }),
    db.user.update({ where: { id: author(30) }, data: { isPrivate: true } }),
    db.post.update({ where: { id: post(32) }, data: { content: "Freshly edited" } }),
    db.accountState.create({ data: { userId: author(33), deactivatedAt: now } }),
    db.postModeration.create({ data: { postId: post(34), hiddenById: viewer } }),
    db.user.update({ where: { id: viewer }, data: { mutedWords: ["gaming 35"] } }),
    db.postMetaSocial.update({ where: { postId: post(36) }, data: { contentWarning: "Sensitive" } }),
  ]);
  const next = await caller.list({ cursor });
  assert.deepEqual(next.items.map((row) => row.id), [31, 32, 37, 38, 39].map(post));
  assert.equal(next.items[0]!.quotedPost, null, "the now-private quote must not survive");
  assert.equal(next.items[1]!.content, "Freshly edited");
  assert.ok(next.nextCursor);
  const final = await caller.list({ cursor: next.nextCursor });
  assert.deepEqual(final.items.map((row) => row.id), [40, 41, 42, 43].map(post));
  assert.equal(final.nextCursor, null);
  const reset = await saveFeedPreferences(db, viewer, { revision: prefs.revision, more: [], less: [], languages: [] });
  assert.ok(reset);
  await assert.rejects(caller.list({ cursor }), { code: "BAD_REQUEST" });
  // A newly public profile cannot retroactively turn its private graph
  // placements into discovery rows after the reader removes the follow.
  const privateAuthors = [2, 3, 4].map(author);
  await db.user.updateMany({ where: { id: { in: privateAuthors } }, data: { isPrivate: true } });
  await db.follow.createMany({ data: privateAuthors.map((followingId) => ({ followerId: viewer, followingId })) });
  const graphPosts = Array.from({ length: 36 }, (_, i) => ({
    id: post(100 + i), authorId: privateAuthors[i % 3]!, content: "Graph only", createdAt: ago((i + 1) * 50),
  }));
  await db.post.createMany({ data: graphPosts });
  await db.postMetaSocial.createMany({ data: graphPosts.map(({ id, authorId }) => ({
    postId: id, authorId, visibility: "public",
  })) });
  const graphPage = await caller.list({});
  const graphCursor = graphPage.nextCursor;
  assert.ok(graphCursor);
  const original = await caller.list({ cursor: graphCursor });
  assert.ok(original.items.some((row) => row.content === "Graph only"));
  await db.user.updateMany({ where: { id: { in: privateAuthors } }, data: { isPrivate: false } });
  await db.follow.deleteMany({ where: { followerId: viewer, followingId: { in: privateAuthors } } });
  const again = await caller.list({ cursor: graphCursor });
  assert.ok(!again.items.some((row) => row.content === "Graph only"));
  await db.accountState.create({ data: { userId: viewer, deactivatedAt: now } });
  await assert.rejects(caller.list({ cursor }), { code: "FORBIDDEN" });
});
