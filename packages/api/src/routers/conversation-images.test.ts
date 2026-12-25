import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import sharp from "sharp";

import { chatRouter } from "./chat";

let fixtureCount = 0;
const conversationId = "group-one";

function fixture() {
  const person = (role: string) => role + "-" + fixtureCount;
  fixtureCount++;
  const ownerId = person("owner");
  const memberId = person("member");
  const { missingMigration, inactive, closing, suspended } = {
    missingMigration: { current: false }, inactive: { current: false }, closing: { current: false }, suspended: { current: false },
  };
  const roles = new Map([
    [ownerId, { role: "owner", status: "active" }], [memberId, { role: "member", status: "active" }],
  ]);
  const images = new Map<string, Uint8Array>();
  const conversation = {
    id: conversationId, type: "group", isPublic: false,
    imageUrl: "https://example.test/legacy.png" as string | null,
    name: "Group", inviteToken: "fixture-private-invite", invitePreviewId: null as string | null, createdAt: new Date(),
  };
  let beforeTransaction: (() => void) | null = null;
  let accesses = 0;
  const readKinds: Array<string | undefined> = [];
  const db = {
    nativeMlsRequired: { findUnique: async () => null },
    $transaction: async (run: (tx: unknown) => Promise<unknown>, options: { isolationLevel: string }) => {
      assert.ok(["ReadCommitted", "RepeatableRead", "Serializable"].includes(options.isolationLevel));
      beforeTransaction?.();
      return run(db);
    },
    $queryRaw: async (query: TemplateStringsArray, target: string, requester: string) => {
      if (query.join("").includes('FROM "conversation"')) {
        if (query.join("").includes('"inviteToken"')) return target === conversation.inviteToken ? [conversation] : [];
        return target === conversation.id ? [conversation] : [];
      }
      assert.match(query.join(""), /FROM "conversation_participant".*FOR SHARE/s);
      assert.equal(target, conversationId);
      assert.ok(roles.has(requester));
      return [];
    },
    user: {
      findUnique: async () => ({ suspendedUntil: suspended.current ? new Date("2099-01-01") : null }),
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })),
    },
    accountState: { findUnique: async () => inactive.current ? { deactivatedAt: new Date() } : null },
    accountDeletion: { findFirst: async () => closing.current ? { userId: ownerId } : null },
    conversation: {
      findUnique: async ({ where }: { where: { id?: string; inviteToken?: string } }) =>
        where.id === conversationId || where.inviteToken === conversation.inviteToken ? conversation : null,
      update: async ({ data }: { data: { imageUrl: null } }) => {
        conversation.imageUrl = data.imageUrl;
        return conversation;
      },
      updateMany: async ({ where, data }: { where: { invitePreviewId: { not: null } }; data: { invitePreviewId: string; imageUrl?: null } }) => {
        assert.deepEqual(where.invitePreviewId, { not: null });
        if (!conversation.invitePreviewId) return { count: 0 };
        Object.assign(conversation, data);
        return { count: 1 };
      },
    },
    conversationParticipant: {
      findUnique: async ({ where }: { where: { conversationId_userId: { userId: string } } }) => roles.get(where.conversationId_userId.userId) ?? null,
      findMany: async () => [],
      createMany: async ({ data }: { data: Array<{ userId: string; role: string; status: string }> }) => {
        for (const { userId, role, status } of data) if (!roles.has(userId)) roles.set(userId, { role, status });
      },
      updateMany: async ({ where, data }: { where: { userId: string | { in: string[] }; status: { in?: string[]; not?: string } }; data: { role: string; status: string } }) => {
        const ids = typeof where.userId === "string" ? [where.userId] : where.userId.in;
        let count = 0;
        for (const id of ids) {
          const prior = roles.get(id);
          if (!prior || (where.status.in && !where.status.in.includes(prior.status)) || prior.status === where.status.not) continue;
          roles.set(id, { role: data.role, status: data.status });
          count++;
        }
        return { count };
      },
    },
    project: { findFirst: async () => null },
    message: { findMany: async () => [], count: async () => 0 },
    conversationImage: {
      findMany: async ({ where }: { where: { kind?: string } }) => {
        accesses++;
        readKinds.push(where.kind);
        if (missingMigration.current) throw Object.assign(new Error(), { code: "P2021" });
        return [...images.entries()].filter(([kind]) => !where.kind || kind === where.kind)
          .map(([kind, bytes]) => ({ kind, bytes }));
      },
      upsert: async ({ create }: { create: { kind: string; bytes: Uint8Array } }) => {
        accesses++;
        if (missingMigration.current) throw Object.assign(new Error(), { code: "P2021" });
        images.set(create.kind, create.bytes);
      },
      deleteMany: async ({ where }: { where: { kind: string } }) => images.delete(where.kind),
    },
  };
  const caller = (id: string | null) => chatRouter.createCaller({
    db, session: id ? { user: { username: "fixture_user", id } } : null,
  } as never);
  const input = (viewerId = ownerId) => ({ conversationId, viewerId });
  return { caller, ownerId, memberId, input, roles, conversation, images, inactive, closing, suspended,
    missingMigration, readKinds, accesses: () => accesses, beforeTransaction: (fn: () => void) => { beforeTransaction = fn; } };
}

async function pngFixture(withOrientation = false) {
  let image = sharp({ create: { width: 900, height: 600, channels: 3, background: "#345" } }).png();
  if (withOrientation) image = image.withMetadata({ orientation: 6 });
  const bytes = await image.toBuffer();
  return { mime: "image/png" as const, base64: bytes.toString("base64") };
}

test("owner can replace and clear private avatar and banner; member receives only normalized raster bytes", async () => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  const member = f.caller(f.memberId);
  const input = f.input();
  const image = await pngFixture(true);
  await owner.setConversationImage({ ...input, kind: "banner", image });
  assert.equal(f.conversation.imageUrl, "https://example.test/legacy.png");
  assert.deepEqual(await owner.setConversationImage({ ...input, kind: "avatar", image }), { ok: true });
  assert.equal(f.conversation.imageUrl, null);
  const { avatar, banner } = await member.readConversationImages(f.input(f.memberId));
  assert.ok(avatar && banner);
  const avatarMetadata = await sharp(Buffer.from(avatar, "base64")).metadata();
  const bannerMetadata = await sharp(Buffer.from(banner, "base64")).metadata();
  assert.equal(avatarMetadata.format, "webp");
  assert.ok(avatarMetadata.width <= 400 && avatarMetadata.height <= 400);
  assert.ok(bannerMetadata.width <= 1280 && bannerMetadata.height <= 600);
  assert.equal(avatarMetadata.orientation, undefined);
  assert.equal(avatarMetadata.exif, undefined);
  assert.ok(f.images.get("avatar")!.length <= 262144);
  const detail = await member.getConversation({ conversationId });
  assert.doesNotMatch(JSON.stringify(detail), /fixture-private-invite|base64|data:image/);
  assert.ok(!JSON.stringify(detail).includes(avatar));
  await owner.setConversationImage({ ...input, kind: "avatar", image: null });
  assert.deepEqual(await member.readConversationImages(f.input(f.memberId)), { avatar: null, banner });
  await owner.setConversationImage({ ...input, kind: "banner", image: null });
  assert.deepEqual(await owner.readConversationImages(input), { avatar: null, banner: null });
});

test("avatar-only reads retrieve no banner bytes and preserve current membership requirements", async () => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  const member = f.caller(f.memberId);
  const image = await pngFixture();
  await owner.setConversationImage({ ...f.input(), kind: "avatar", image });
  await owner.setConversationImage({ ...f.input(), kind: "banner", image });

  const memberInput = { ...f.input(f.memberId), avatarOnly: true as const };
  assert.deepEqual(await member.readConversationImages(memberInput), {
    avatar: Buffer.from(f.images.get("avatar")!).toString("base64"),
    banner: null,
  });
  assert.deepEqual(f.readKinds, ["avatar"]);

  await assert.rejects(f.caller(null).readConversationImages(memberInput), { code: "UNAUTHORIZED" });
  await assert.rejects(f.caller("outsider").readConversationImages(memberInput), { code: "NOT_FOUND" });
  await assert.rejects(f.caller("outsider").readConversationImages({ ...memberInput, viewerId: "outsider" }), { code: "NOT_FOUND" });
  f.roles.set(f.memberId, { role: "member", status: "removed" });
  await assert.rejects(member.readConversationImages(memberInput), { code: "NOT_FOUND" });
  assert.deepEqual(f.readKinds, ["avatar"], "denied reads do not access image bytes");

  const unsupportedWrite = { ...f.input(), avatarOnly: true, kind: "avatar" as const, image: null };
  await assert.rejects(owner.setConversationImage(unsupportedWrite), { code: "BAD_REQUEST" });
});

test("groups, private channel images and invite secrets require current membership; a public group flag is ignored", async () => {
  const f = fixture();
  const member = f.caller(f.memberId);
  const memberInput = f.input(f.memberId);
  const owner = f.caller(f.ownerId);
  const outsider = "anonymous-fixture";
  const request = f.caller(outsider);
  await assert.rejects(f.caller(null).readConversationImages(f.input()), { code: "UNAUTHORIZED" });
  await assert.rejects(request.readConversationImages(f.input()), { code: "NOT_FOUND" });
  f.conversation.isPublic = true;
  await assert.rejects(request.readConversationImages(f.input(outsider)), { code: "NOT_FOUND" });
  await assert.rejects(member.setConversationImage({ ...memberInput, kind: "avatar", image: null }), { code: "NOT_FOUND" });
  for (const status of ["invited", "request", "left", "removed"]) {
    f.roles.set(f.memberId, { role: "admin", status });
    await assert.rejects(member.readConversationImages(memberInput), { code: "NOT_FOUND" });
    await assert.rejects(member.setConversationImage({ ...memberInput, kind: "avatar", image: null }), { code: "NOT_FOUND" });
  }
  assert.equal(f.accesses(), 0, "unauthorized readers never fetch bytes");

  f.conversation.type = "channel";
  assert.deepEqual(await request.readConversationImages(f.input(outsider)), { avatar: null, banner: null });
  f.conversation.isPublic = false;
  await assert.rejects(request.readConversationImages(f.input(outsider)), { code: "NOT_FOUND" });

  f.conversation.isPublic = true;
  f.roles.set(f.memberId, { role: "moderator", status: "left" });
  const detail = await member.getConversation({ conversationId });
  assert.equal(detail.inviteToken, null);
  assert.equal(detail.imageUrl, null);
  await assert.rejects(member.readConversationImages(memberInput), { code: "NOT_FOUND" });
  f.roles.set(f.memberId, { role: "moderator", status: "active" });
  assert.equal((await member.getConversation({ conversationId })).inviteToken, "fixture-private-invite");
  await assert.rejects(member.setConversationImage({ ...memberInput, kind: "avatar", image: null }), { code: "NOT_FOUND" });
  f.roles.set(f.memberId, { role: "admin", status: "active" });
  assert.deepEqual(await member.setConversationImage({ ...memberInput, kind: "avatar", image: null }), { ok: true });

  f.conversation.type = "dm";
  await assert.rejects(owner.readConversationImages(f.input()), { code: "NOT_FOUND" });
  await assert.rejects(owner.setConversationImage({ ...f.input(), kind: "avatar", image: null }), { code: "NOT_FOUND" });
});

test("rechecks permission in the write snapshot and fails closed for unavailable users", async () => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  const input = f.input();
  for (const status of [f.inactive, f.closing, f.suspended]) {
    status.current = true;
    await assert.rejects(owner.readConversationImages(input), (error) =>
      (error as { code?: string }).code === "NOT_FOUND" || (error as { code?: string }).code === "FORBIDDEN");
    status.current = false;
  }
  f.beforeTransaction(() => f.roles.set(f.ownerId, { role: "member", status: "active" }));
  await assert.rejects(owner.setConversationImage({ ...input, kind: "banner", image: await pngFixture() }), { code: "NOT_FOUND" });
  assert.equal(f.images.size, 0);
});

test("rejects external URLs, mismatched MIME, unsafe raster and denylisted samples before persistence", async (t) => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  const input = f.input();
  const prior = process.env.MODERATION_BLOCKED_SHA256;
  t.after(() => {
    if (prior === undefined) delete process.env.MODERATION_BLOCKED_SHA256;
    else process.env.MODERATION_BLOCKED_SHA256 = prior;
  });
  delete process.env.MODERATION_BLOCKED_SHA256;
  await assert.rejects(owner.updateConversation({ conversationId, imageUrl: "https://example.test/tracker.png" } as never), { code: "BAD_REQUEST" });
  for (const image of [
    { mime: "image/svg+xml", base64: "PHN2Zz4=" },
    { mime: "image/png", base64: "YWJjZA==" },
    { mime: "image/png", base64: "A".repeat(4 * Math.ceil(512 * 1024 / 3) + 4) },
    { ...await pngFixture(), mime: "image/jpeg" },
  ]) await assert.rejects(owner.setConversationImage({ ...input, kind: "avatar", image: image as never }), { code: "BAD_REQUEST" });
  const oversizedRaster = await sharp({ create: { width: 2600, height: 2400, channels: 3, background: "#345" } }).png().toBuffer();
  await assert.rejects(owner.setConversationImage({
    ...input, kind: "avatar", image: { mime: "image/png", base64: oversizedRaster.toString("base64") },
  }), { code: "BAD_REQUEST" });
  const image = await pngFixture();
  process.env.MODERATION_BLOCKED_SHA256 = createHash("sha256").update(Buffer.from(image.base64, "base64")).digest("hex");
  await assert.rejects(owner.setConversationImage({ ...input, kind: "avatar", image }), {
    code: "BAD_REQUEST", message: "error.contentPolicy",
  });
  assert.equal(f.images.size, 0);
});

test("without the new table a known member sees no visual and edits report unavailable", async () => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  f.missingMigration.current = true;
  assert.deepEqual(await owner.readConversationImages(f.input()), { avatar: null, banner: null });
  await assert.rejects(owner.setConversationImage({ ...f.input(), kind: "avatar", image: await pngFixture() }), { code: "SERVICE_UNAVAILABLE" });
  assert.equal(f.conversation.imageUrl, "https://example.test/legacy.png");
});

test("voluntary joins cannot revive a removal or restore prior settings authority", async () => {
  const f = fixture();
  f.conversation.type = "channel";
  f.roles.set(f.memberId, { role: "admin", status: "left" });
  const reader = f.caller(f.memberId);
  const input = f.input(f.memberId);
  assert.deepEqual(await reader.joinByInvite({ token: f.conversation.inviteToken }), { conversationId });
  assert.equal((await reader.getConversation({ conversationId })).myRole, "subscriber");
  assert.equal((await reader.getConversation({ conversationId })).inviteToken, null);
  await assert.rejects(reader.setConversationImage({ ...input, kind: "avatar", image: null }), { code: "NOT_FOUND" });
  f.roles.set(f.memberId, { role: "moderator", status: "removed" });
  await assert.rejects(reader.joinByInvite({ token: f.conversation.inviteToken }), { code: "FORBIDDEN" });
  f.conversation.isPublic = true;
  await assert.rejects(reader.subscribe({ conversationId }), { code: "FORBIDDEN" });
  assert.deepEqual(f.roles.get(f.memberId), { role: "moderator", status: "removed" });
  f.roles.set(f.memberId, { role: "moderator", status: "left" });
  await reader.subscribe({ conversationId });
  assert.deepEqual(f.roles.get(f.memberId), { role: "subscriber", status: "active" });
  await assert.rejects(reader.setConversationImage({ ...input, kind: "banner", image: null }), { code: "NOT_FOUND" });
  f.roles.set(f.memberId, { role: "admin", status: "active" });
  await reader.joinByInvite({ token: f.conversation.inviteToken });
  assert.equal((await reader.getConversation({ conversationId })).myRole, "admin");
});

test("replacing or removing artwork rotates only an opted-in public ID", async () => {
  const f = fixture();
  const owner = f.caller(f.ownerId);
  const originalInvite = f.conversation.inviteToken;
  await owner.setConversationImage({ ...f.input(), kind: "banner", image: await pngFixture() });
  assert.equal(f.conversation.invitePreviewId, null);
  f.conversation.invitePreviewId = "p".repeat(32);
  await owner.setConversationImage({ ...f.input(), kind: "avatar", image: await pngFixture() });
  const first = f.conversation.invitePreviewId!;
  assert.match(first, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(first, "p".repeat(32));
  await owner.setConversationImage({ ...f.input(), kind: "avatar", image: null });
  assert.match(f.conversation.invitePreviewId!, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(f.conversation.invitePreviewId, first);
  assert.equal(f.conversation.inviteToken, originalInvite);
});
