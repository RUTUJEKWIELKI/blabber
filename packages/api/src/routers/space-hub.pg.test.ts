import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPrismaClient } from "@blabber/db";
import sharp from "sharp";
import { accountRouter } from "./account";
import { extrasRouter } from "./extras";
import { spaceHubRouter } from "./space-hub";

test(
  "Space stewardship, explicit consent and private conversation boundaries on PostgreSQL",
  {
    skip: process.env.RUN_CHAT_PG !== "1",
  },
  async (t) => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    assert.equal(process.env.CI, "true");
    assert.equal(process.env.NODE_ENV, "test");
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    assert.equal(url.username, "blabber");
    assert.equal(url.pathname, "/blabber_test");
    const db = createPrismaClient({ DATABASE_URL: url.toString() });
    const owner = randomUUID(),
      user = randomUUID(),
      stranger = randomUUID();
    const ids = [owner, user, stranger],
      handle = (id: string) => "s" + id.replaceAll("-", "").slice(0, 14);
    const ctx = (id: string) =>
      ({ db, session: { user: { id, username: handle(id) } } }) as never;
    const hub = (id: string) => spaceHubRouter.createCaller(ctx(id)),
      extras = (id: string) => extrasRouter.createCaller(ctx(id));
    t.after(async () => {
      try {
        await db.user.deleteMany({ where: { id: { in: ids } } });
      } finally {
        await db.$disconnect();
      }
    });
    await db.user.createMany({
      data: ids.map((id) => ({
        id,
        username: handle(id),
        name: "Synthetic",
        email: id + "@example.test",
      })),
    });
    const label = "Málaga coast " + owner;
    const { id: spaceId } = await extras(owner).createSpace({ name: label });
    const setAudience = (audience: "everyone" | "mutuals" | "nobody") =>
      accountRouter
        .createCaller(ctx(user))
        .setGroupInvitePreference({ userId: user, audience });
    const target = (viewerId: string) => ({ viewerId, spaceId });
    const invite = () =>
      hub(owner).invite({ ...target(owner), username: handle(user) });
    const inbox = () => hub(user).invitations({ viewerId: user });
    const accept = () =>
      hub(user).respond({ ...target(user), action: "accept" });
    const privateRoom = await db.conversation.create({
      data: {
        name: "Restricted fixture",
        type: "group",
        isPublic: false,
        createdById: owner,
        spaceId,
        participants: { create: { userId: owner, role: "owner" } },
      },
    });
    const find = () => extras(user).listSpaces({ query: "malaga " + owner });
    await t.test(
      "discovery is accent insensitive; literal search and chat counts never expose a private group",
      async () => {
        const result = await find();
        assert.equal(result.items.length, 1);
        assert.equal(result.items[0]?.hasPublicChannel, false);
        assert.equal(result.items[0]?.channelCount, 0);
        assert.deepEqual(
          (await extras(user).listSpaces({ query: "%" + owner })).items,
          [],
        );
        const query = { query: owner, discoverableOnly: true };
        assert.deepEqual((await extras(user).listSpaces(query)).items, []);
        const channel = await db.conversation.create({
          data: {
            name: "Open fixture",
            type: "channel",
            isPublic: true,
            createdById: owner,
            spaceId,
          },
        });
        assert.deepEqual(
          (await extras(user).listSpaces(query)).items.map((s) => s.id),
          [spaceId],
        );
        assert.deepEqual((await extras(owner).listSpaces(query)).items, []);
        await db.conversation.delete({ where: { id: channel.id } });
      },
    );
    await t.test(
      "stable directory pagination handles equal timestamps and searches beyond the first 50",
      async () => {
        const prefix = "Archive " + owner;
        const at = new Date(2026, 1, 1);
        const rows = Array.from({ length: 53 }, (_, index) => ({
          ownerId: owner,
          name: prefix + " " + String(index).padStart(3, "0"),
          createdAt: at,
        }));
        await db.space.createMany({ data: rows });
        const first = await extras(user).listSpaces({ query: prefix });
        assert.equal(first.items.length, 50);
        assert.ok(first.nextCursor);
        const second = await extras(user).listSpaces({
          query: prefix,
          cursor: first.nextCursor,
        });
        assert.equal(second.items.length, 3);
        assert.equal(second.nextCursor, null);
        assert.equal(
          new Set([...first.items, ...second.items].map((space) => space.id))
            .size,
          53,
        );
        assert.deepEqual(
          (
            await extras(user).listSpaces({ query: second.items[0]!.name })
          ).items.map((space) => space.id),
          [second.items[0]!.id],
        );
        await db.space.deleteMany({
          where: { ownerId: owner, name: { startsWith: prefix } },
        });
      },
    );
    await t.test(
      "targeted requests recheck preferences, expire, can be withdrawn, and never auto-enrol",
      async () => {
        await invite();
        assert.deepEqual(await inbox(), []);
        await setAudience("everyone");
        await invite();
        assert.deepEqual(
          (await inbox()).map((x) => x.id),
          [spaceId],
        );
        assert.deepEqual(await hub(owner).roster(target(owner)), {
          members: [],
          next: null,
        });
        await assert.rejects(hub(stranger).invitations({ viewerId: user }), {
          code: "FORBIDDEN",
        });
        await assert.rejects(
          hub(stranger).respond({ ...target(stranger), action: "accept" }),
          { code: "NOT_FOUND" },
        );
        await setAudience("nobody");
        assert.deepEqual(await inbox(), []);
        await assert.rejects(accept(), { code: "NOT_FOUND" });
        await setAudience("everyone");
        assert.deepEqual(
          await inbox(),
          [],
          "widening preferences does not restore a closed request",
        );
        await db.spaceMembership.deleteMany({
          where: { spaceId, userId: user },
        });
        await invite();
        await hub(owner).withdraw({ ...target(owner), username: handle(user) });
        await invite();
        assert.deepEqual(
          await inbox(),
          [],
          "withdrawal is not silently resent",
        );
        // Make a fresh invitation eligible without waiting out the 30-day cooldown.
        await db.spaceMembership.deleteMany({
          where: { spaceId, userId: user },
        });
        await invite();
        await db.spaceMembership.update({
          where: { spaceId_userId: { spaceId, userId: user } },
          data: { expiresAt: new Date(0) },
        });
        assert.deepEqual(await inbox(), []);
        await assert.rejects(accept(), { code: "NOT_FOUND" });
        await db.spaceMembership.deleteMany({
          where: { spaceId, userId: user },
        });
        await invite();
        const results = await Promise.allSettled([accept(), accept()]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(
          (await extras(user).getSpace({ id: spaceId })).space.myRole,
          "member",
        );
        assert.deepEqual(
          (await extras(user).getSpace({ id: spaceId })).channels,
          [],
        );
        assert.equal(
          await db.conversationParticipant.count({
            where: { conversationId: privateRoom.id, userId: user },
          }),
          0,
        );
        assert.deepEqual(
          (
            await extras(user).listSpaces({ query: owner, yours: true })
          ).items.map((s) => s.id),
          [spaceId],
        );
      },
    );
    await t.test(
      "a moderator can pin only announcements; demotion immediately removes that permission",
      async () => {
        const announce = () =>
          hub(user).announce({ ...target(user), text: "Bring a sketchbook." });
        await assert.rejects(announce(), { code: "FORBIDDEN" });
        await hub(owner).member({
          ...target(owner),
          userId: user,
          action: "moderator",
        });
        await announce();
        assert.equal(
          (await extras(stranger).getSpace({ id: spaceId })).space.announcement,
          "Bring a sketchbook.",
        );
        await assert.rejects(hub(user).roster(target(user)), {
          code: "FORBIDDEN",
        });
        await assert.rejects(
          hub(user).member({
            ...target(user),
            userId: stranger,
            action: "moderator",
          }),
          { code: "FORBIDDEN" },
        );
        await assert.rejects(
          hub(user).setArt({ ...target(user), kind: "banner", image: null }),
          { code: "FORBIDDEN" },
        );
        await hub(owner).member({
          ...target(owner),
          userId: user,
          action: "member",
        });
        await assert.rejects(announce(), { code: "FORBIDDEN" });
        await hub(owner).announce({ ...target(owner), text: "" });
        assert.equal(
          (await extras(user).getSpace({ id: spaceId })).space.announcement,
          null,
        );
      },
    );
    await t.test(
      "uploaded artwork is normalized; blocked, muted, inactive and cross-account reads are withheld",
      async () => {
        const source = await sharp({
          create: { width: 10, height: 6, channels: 3, background: "#339988" },
        })
          .png()
          .toBuffer();
        const image = {
          mime: "image/png" as const,
          base64: source.toString("base64"),
        };
        for (const kind of ["avatar", "banner"] as const)
          await hub(owner).setArt({ ...target(owner), kind, image });
        const art = await hub(user).art({ ...target(user), avatarOnly: true });
        assert.equal(art.banner, null);
        const meta = await sharp(Buffer.from(art.avatar!, "base64")).metadata();
        assert.equal(meta.format, "webp");
        assert.equal(meta.width, 64);
        assert.ok(Buffer.from(art.avatar!, "base64").length <= 16384);
        assert.equal((await find()).items[0]?.hasAvatar, true);
        await assert.rejects(
          hub(owner).setArt({
            ...target(owner),
            kind: "avatar",
            image: { ...image, base64: "bm90YW5pbWFnZQ==" },
          }),
          { code: "BAD_REQUEST" },
        );
        await assert.rejects(hub(stranger).art(target(user)), {
          code: "FORBIDDEN",
        });
        await db.blockedUser.create({
          data: { blockerId: user, blockedId: owner },
        });
        assert.deepEqual((await find()).items, []);
        await assert.rejects(hub(user).art(target(user)), {
          code: "NOT_FOUND",
        });
        await assert.rejects(extras(user).getSpace({ id: spaceId }), {
          code: "NOT_FOUND",
        });
        assert.deepEqual((await hub(owner).roster(target(owner))).members, []);
        await db.blockedUser.deleteMany({
          where: { blockerId: user, blockedId: owner },
        });
        await db.mutedUser.create({ data: { muterId: user, mutedId: owner } });
        assert.deepEqual((await find()).items, []);
        await db.mutedUser.deleteMany({
          where: { muterId: user, mutedId: owner },
        });
        await db.accountState.create({
          data: { userId: owner, deactivatedAt: new Date() },
        });
        assert.deepEqual((await find()).items, []);
        await db.accountState.deleteMany({ where: { userId: owner } });
        await hub(owner).setArt({
          ...target(owner),
          kind: "avatar",
          image: null,
        });
        assert.equal((await hub(user).art(target(user))).avatar, null);
      },
    );
    await t.test(
      "leaving or deleting a Space never deletes or changes the private room",
      async () => {
        await hub(user).respond({ ...target(user), action: "leave" });
        assert.equal(
          (await extras(user).getSpace({ id: spaceId })).space.myRole,
          null,
        );
        await extras(owner).deleteSpace({ spaceId, confirmation: label });
        assert.equal(await db.spaceMembership.count({ where: { spaceId } }), 0);
        assert.equal(await db.spaceArtwork.count({ where: { spaceId } }), 0);
        assert.equal(
          (
            await db.conversation.findUniqueOrThrow({
              where: { id: privateRoom.id },
            })
          ).spaceId,
          null,
        );
      },
    );
  },
);
