import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

import sharp from "sharp";

import { prepareReplyImage, sealReplyImage } from "../lib/private-reply-media";
import { postRouter } from "./post";

test("reply-only inputs reject missing configuration, wrong account or conversation, public media, malformed bytes and oversize", async t => {
  const authorId = randomUUID();
  const parentId = randomUUID();
  const original = process.env.REPLY_MEDIA_SECRET;
  t.after(() => {
    if (original === undefined) delete process.env.REPLY_MEDIA_SECRET;
    else process.env.REPLY_MEDIA_SECRET = original;
  });
  const replyImage = { authorId, parentId, mime: "image/png" as const, base64: "YWJj", alt: "Example" };
  const ctx = { db: { user: { findUnique: async () => ({ suspendedUntil: null }) } }, session: { user: { username: "fixture_user", id: authorId } } };
  const api = postRouter.createCaller(ctx as never);
  const payload = { content: "Reply", parentId, replyImage };
  delete process.env.REPLY_MEDIA_SECRET;
  assert.equal(await api.replyImagesAvailable(), false);
  await assert.rejects(api.create(payload), { code: "SERVICE_UNAVAILABLE" });
  process.env.REPLY_MEDIA_SECRET = randomBytes(32).toString("base64");
  assert.equal(await api.replyImagesAvailable(), true);
  await assert.rejects(postRouter.createCaller({ ...ctx, session: null } as never).readReplyImage({
    viewerId: authorId, id: "p",
  }), { code: "UNAUTHORIZED" });
  await assert.rejects(api.readReplyImage({ viewerId: "other", id: "p" }), { code: "NOT_FOUND" });
  for (const fields of [
    { authorId: "other" }, { parentId: "wrong" }, { mime: "image/svg+xml" as never },
    { base64: Buffer.from("<svg/>").toString("base64") }, { base64: "iVBORw0KGgo=" },
    { base64: Buffer.alloc(512 * 1024 + 1).toString("base64") }, { alt: " " },
  ]) {
    await assert.rejects(api.create({ ...payload, replyImage: { ...replyImage, ...fields } }), { code: "BAD_REQUEST" });
  }
  await assert.rejects(api.create({ content: "Post", meta: { visibility: "public" }, replyImage }), { code: "BAD_REQUEST" });
  for (const fields of [
    { imageUrl: "https://example.test/1.jpg" }, { linkUrl: "https://example.test" }, { linkImage: "https://example.test/2.jpg" },
    { pollOptions: ["a", "b"] }, { scheduledAt: new Date(Date.now() + 60_000).toISOString() }, { quotedPostId: "p" },
  ]) await assert.rejects(api.create({ ...payload, ...fields }), { code: "BAD_REQUEST" });

  for (const format of ["png", "jpeg", "webp"] as const) {
    const source = await sharp({ create: { width: 10, height: 10, channels: 3, background: "green" } })
      .withMetadata().toFormat(format).toBuffer();
    const data = await prepareReplyImage({ ...replyImage, mime: `image/${format}`, base64: source.toString("base64") }, authorId, parentId);
    const meta = await sharp(data.subarray(2 + data.readUInt16BE())).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.exif, undefined);
    const ref = { id: "reply", parentId, authorId };
    const sealed = sealReplyImage(data, ref);
    assert.notDeepEqual(sealReplyImage(data, ref), sealed);
    assert.equal(sealed.includes(Buffer.from(replyImage.alt)), false);
  }
});
