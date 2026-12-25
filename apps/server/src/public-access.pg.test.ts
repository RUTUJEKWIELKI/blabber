import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import Fastify from "fastify";

import { registerBotRoutes } from "./bots";
import { registerEmbedRoutes } from "./embed";
import { registerPlatformRoutes } from "./platform";

// The migration job runs this separately with the local-postgres.mjs preload.
// Never allow repository test fixtures to be written to a hosted database.
test("public projections, counts and bot reads honor audience changes in PostgreSQL", {
  skip: process.env.RUN_PUBLIC_ACCESS_PG !== "1",
}, async (t) => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");

  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const app = Fastify({ logger: false });
  const options = { db, webOrigin: "https://web.example.test", serverOrigin: "https://api.example.test" };
  registerEmbedRoutes(app as never, options);
  registerPlatformRoutes(app as never, options);
  registerBotRoutes(app, { db, redis: null, webOrigins: [], sessionInfo: async () => null });

  const authorId = randomUUID();
  const username = "fixture" + authorId.slice(0, 8);
  const token = "ibot_" + randomBytes(32).toString("base64url");
  const actorIds = Array.from({ length: 5 }, () => randomUUID());
  const fixtureIds = [authorId, ...actorIds];
  t.after(async () => {
    await app.close();
    try {
      await db.$transaction([
        db.postMetaSocial.deleteMany({ where: { authorId: { in: fixtureIds } } }),
        db.accountState.deleteMany({ where: { userId: { in: fixtureIds } } }),
        db.accountDeletion.deleteMany({ where: { userId: { in: fixtureIds } } }),
        db.user.deleteMany({ where: { id: { in: fixtureIds } } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  });

  await db.user.create({
    data: { id: authorId, name: "Fixture", username, email: username + "@example.test" },
  });
  await db.botToken.create({
    data: {
      ownerId: authorId,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      name: "Fixture",
      scopes: ["posts:read"],
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const create = async (visibility: string | null, parentId: string | null = null, owner: string = authorId) => {
    const { id } = await db.post.create({ data: { authorId: owner, parentId, content: "Synthetic fixture" } });
    if (visibility) await db.postMetaSocial.create({ data: { authorId: owner, postId: id, visibility } });
    return id;
  };
  const id = await create("public");
  await create(null);
  await create("onlyMe");
  await create("public", id);
  await create("friends", id);
  await create(null, id);

  // Exact anonymous interaction counts are tested against real relations and
  // side-table account state, not merely mocked aggregate projections.
  const [publicActor, privateActor, pausedActor, closingActor, suspendedActor] = actorIds as [string, string, string, string, string];
  await db.user.createMany({ data: actorIds.map(actorId => ({
    id: actorId, name: "Synthetic actor", username: "fixture" + actorId.slice(0, 8),
    email: actorId + "@example.test", isPrivate: actorId === privateActor,
    suspendedUntil: actorId === suspendedActor ? new Date("2099-01-01") : null,
  })) });
  await db.accountState.create({ data: { userId: pausedActor, deactivatedAt: new Date() } });
  await db.accountDeletion.create({ data: { userId: closingActor, deleteAfter: new Date("2099-01-01") } });
  await db.like.createMany({ data: actorIds.map(userId => ({ userId, postId: id })) });
  await db.repost.createMany({ data: actorIds.map(userId => ({ userId, postId: id })) });
  for (const owner of actorIds) await create("public", id, owner);
  const restrictedReply = await create("public", id, publicActor);
  await db.postMetaSocial.update({ where: { postId: restrictedReply }, data: { title: "[NSFW] restricted" } });


  // The thread root is public and the later part carries explicit public
  // metadata, but guest and bot projections deliberately show roots only.
  const part = await create("public");
  await db.postMetaSocial.update({ where: { postId: id }, data: { kind: "thread", threadId: id, threadPosition: 1 } });
  await db.postMetaSocial.update({
    where: { postId: part },
    data: { kind: "thread", threadId: id, threadPosition: 2 },
  });

  // Simulate delayed publication without running a global sweep. Both the
  // public feeds and counts must wait for the worker's committed transition.
  const overdue = await create("public");
  const overdueReply = await create("public", id);
  await db.post.updateMany({
    where: { id: { in: [overdue, overdueReply] } },
    data: { scheduledAt: new Date("2000-01-01") },
  });

  const feed = "/feed/users/" + username + ".json";
  const embed = "/embed/posts/" + id;
  const partEmbed = "/embed/posts/" + part;
  assert.equal((await app.inject({ url: partEmbed })).statusCode, 404);
  const bot = () => app.inject({ url: "/api/bots/v1/posts", headers: { authorization: "Bearer " + token } });
  assert.equal((await app.inject({ url: "/embed/posts/" + overdue })).statusCode, 404);
  const publicCard = await app.inject({ url: embed + "?lang=en" });
  assert.equal(publicCard.statusCode, 200);
  assert.match(publicCard.body, />2 replies</);
  assert.match(publicCard.body, />1 like</);
  assert.match(publicCard.body, />1 repost</);
  await db.user.update({ where: { id: publicActor }, data: { isPrivate: true } });
  const changedCard = await app.inject({ url: embed + "?lang=en" });
  assert.match(changedCard.body, />1 reply</);
  assert.match(changedCard.body, />0 likes</);
  assert.match(changedCard.body, />0 reposts</);
  await db.user.update({ where: { id: publicActor }, data: { isPrivate: false } });
  assert.match((await app.inject({ url: "/embed/users/" + username })).body, />1 post</);
  assert.deepEqual((await app.inject({ url: feed })).json().items.map((item: { id: string }) => item.id),
    [options.serverOrigin + "/s/posts/" + id]);
  assert.deepEqual((await bot()).json().posts.map((item: { id: string }) => item.id), [id]);

  await db.postMetaSocial.update({ where: { postId: id }, data: { visibility: "onlyMe" } });
  assert.equal((await app.inject({ url: embed })).statusCode, 404);
  assert.equal((await app.inject({ url: partEmbed })).statusCode, 404);
  assert.deepEqual((await app.inject({ url: feed })).json().items, []);
  assert.deepEqual((await bot()).json().posts, []);

  await db.post.update({ where: { id: overdue }, data: { scheduledAt: null } });
  assert.equal((await app.inject({ url: "/embed/posts/" + overdue })).statusCode, 200);
  assert.deepEqual((await bot()).json().posts.map((item: { id: string }) => item.id), [overdue]);

  await db.postMetaSocial.update({ where: { postId: id }, data: { visibility: "public" } });
  await db.accountState.create({ data: { userId: authorId, deactivatedAt: new Date() } });
  assert.equal((await app.inject({ url: feed })).statusCode, 404);
  assert.equal((await bot()).statusCode, 403);
});
