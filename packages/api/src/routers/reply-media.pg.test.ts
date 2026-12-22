import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import sharp from "sharp";

import { postRouter } from "./post";

test("private reply images follow current conversation access and cannot be rebound in PostgreSQL", {
  skip: process.env.RUN_REPLY_MEDIA_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const original = process.env.REPLY_MEDIA_SECRET;
  process.env.REPLY_MEDIA_SECRET = randomBytes(32).toString("base64");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const ownerId = randomUUID(), authorId = randomUUID(), viewerId = randomUUID();
  const ids = [ownerId, authorId, viewerId];
  t.after(async () => {
    if (original === undefined) delete process.env.REPLY_MEDIA_SECRET;
    else process.env.REPLY_MEDIA_SECRET = original;
    try {
      await db.postMetaSocial.deleteMany({ where: { authorId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic", email: id + "@example.test" })) });
  const caller = (id: string) => postRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } as never });
  const owner = caller(ownerId), author = caller(authorId), viewer = caller(viewerId);
  const parentId = (await owner.create({ content: "Topic", meta: { visibility: "onlyMe" } })).id as string;
  const source = await sharp({ create: { width: 3, height: 4, channels: 3, background: "blue" } }).png().toBuffer();
  const replyImage = { parentId, authorId, mime: "image/png" as const, base64: source.toString("base64"), alt: "Blue sky" };
  const payload = { parentId, content: "A photo", replyImage, meta: { visibility: "inherit" as const } };
  await assert.rejects(author.create(payload), { code: "FORBIDDEN" });
  assert.equal(await db.post.count({ where: { authorId } }), 0);
  const audience = (visibility: string) => db.postMetaSocial.update({ where: { postId: parentId }, data: { visibility } });
  await audience("public");
  const reply = await author.create(payload);
  const id = reply.id as string;
  assert.equal(reply.hasReplyImage, true);
  assert.equal(reply.imageUrl, null);
  const detail = await viewer.byId({ id });
  assert.equal(detail.post.hasReplyImage, true);
  assert.doesNotMatch(JSON.stringify(detail), /Blue sky|base64|sealed|privateReplyMedia/);
  const read = () => viewer.readReplyImage({ id, viewerId });
  const denied = async () => assert.rejects(read(), { code: "NOT_FOUND" });
  const photo = await read();
  assert.equal(photo.alt, replyImage.alt);
  assert.equal((await sharp(Buffer.from(photo.base64, "base64")).metadata()).format, "webp");
  await audience("onlyMe");
  await denied();
  await assert.rejects(author.readReplyImage({ id, viewerId: authorId }), { code: "NOT_FOUND" });
  await audience("public");
  for (const [blockerId, blockedId] of [[ownerId, viewerId], [viewerId, authorId]] as const) {
    await db.blockedUser.create({ data: { blockerId, blockedId } });
    await denied();
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId, blockedId } } });
  }
  await db.user.update({ where: { id: authorId }, data: { isPrivate: true } });
  await denied();
  await db.follow.create({ data: { followerId: viewerId, followingId: authorId } });
  assert.deepEqual(await read(), photo);
  await db.postModeration.create({ data: { postId: parentId, hiddenById: ownerId } });
  await denied();
  await db.postModeration.delete({ where: { postId: parentId } });
  await db.post.update({ where: { id }, data: { deletedAt: new Date() } });
  await denied();
  await db.post.update({ where: { id }, data: { deletedAt: null } });
  const secondId = (await author.create(payload)).id as string;
  const saved = await db.privateReplyMedia.findUniqueOrThrow({ where: { postId: secondId } });
  await db.privateReplyMedia.update({ where: { postId: id }, data: { sealed: saved.sealed } });
  await denied();
  await db.post.delete({ where: { id: parentId } });
  assert.equal(await db.privateReplyMedia.count({ where: { postId: { in: [id, secondId] } } }), 0);
});
