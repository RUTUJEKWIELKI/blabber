import assert from "node:assert/strict";
import { test } from "node:test";

import sharp from "sharp";

import {
  isPublicInvitePreviewCurrent, readInvitePreviewMetadata, readPublicInvitePreview,
} from "../lib/public-invite-preview";
import { chatRouter } from "./chat";

const conversationId = "fixture-conversation";
const originalToken = "a".repeat(48);

function fixture() {
  const members = new Map([
    ["owner", { status: "active", role: "owner" }],
    ["admin", { status: "active", role: "admin" }],
    ["mod", { status: "active", role: "moderator" }],
    ["member", { status: "active", role: "member" }],
    ["left", { status: "left", role: "admin" }],
  ]);
  const row = {
    id: conversationId, type: "group", name: "Example group", imageUrl: null, isPublic: false,
    inviteToken: originalToken as string | null, invitePreviewId: null as string | null,
    createdAt: new Date(), createdById: "owner",
  };
  const assets = new Map<string, Uint8Array>();
  let queries = 0;
  let assetReads = 0;
  let missing = false;
  let projectChat = false;
  const db = {
    $queryRaw: async (query: TemplateStringsArray, target: string, requester: string) => {
      if (query.join("").includes('FROM "conversation"')) return target === row.inviteToken ? [row] : [];
      assert.match(query.join(""), /FROM "conversation_participant".*FOR SHARE/s);
      assert.equal(target, conversationId);
      assert.equal(typeof requester, "string");
      return [];
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>, options: { isolationLevel: string }) => {
      assert.ok(["ReadCommitted", "RepeatableRead", "Serializable"].includes(options.isolationLevel));
      return run(db);
    },
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    project: { findFirst: async () => projectChat ? { id: "fixture-project" } : null },
    accountState: { findUnique: async () => null },
    accountDeletion: { findFirst: async () => null },
    message: { findMany: async () => [], count: async () => 0 },
    conversationParticipant: {
      findUnique: async ({ where }: { where: { conversationId_userId: { userId: string } } }) => members.get(where.conversationId_userId.userId) ?? null,
      findMany: async () => [],
    },
    conversation: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === conversationId ? row : null,
      findFirst: async ({ where }: { where: { inviteToken?: string | { not: null }; invitePreviewId?: string | { not: null }; type: { in: string[] } } }) => {
        queries++;
        if (missing) throw Object.assign(new Error(), { code: "P2022" });
        assert.ok(where.inviteToken && where.invitePreviewId);
        if (!row.inviteToken || !row.invitePreviewId || !where.type.in.includes(row.type)) return null;
        if (typeof where.inviteToken === "string" && where.inviteToken !== row.inviteToken) return null;
        if (typeof where.invitePreviewId === "string" && where.invitePreviewId !== row.invitePreviewId) return null;
        return row;
      },
      update: async ({ data }: { data: { inviteToken?: string | null; invitePreviewId: string | null } }) => {
        Object.assign(row, data);
        return { id: row.id };
      },
    },
    conversationImage: {
      findMany: async () => {
        assetReads++;
        return [...assets.entries()].map(([kind, bytes]) => ({ kind, bytes }));
      },
    },
  };
  const caller = (id: string | null) => chatRouter.createCaller({ db, session: id ? { user: { username: "fixture_user", id } } : null } as never);
  const enable = (viewerId: string, enabled: boolean) => caller(viewerId).setPublicInvitePreview({ conversationId, viewerId, enabled });
  return { caller, enable, db: db as never, row, assets, members, reads: () => ({ queries, assetReads }), linkProject: () => { projectChat = true; }, unavailable: () => { missing = true; } };
}

test("only active admins opt in, current invite is required and the preview flag is moderator-only", async () => {
  const f = fixture();
  const options = { conversationId };
  assert.equal(await readInvitePreviewMetadata(f.db, originalToken), null);
  assert.equal((await f.caller("owner").getConversation(options)).publicInvitePreview, false);
  assert.equal((await f.caller("member").getConversation(options)).publicInvitePreview, undefined);
  for (const id of ["mod", "member", "left", "outsider"])
    await assert.rejects(f.enable(id, true), { code: "NOT_FOUND" });
  await assert.rejects(f.caller(null).setPublicInvitePreview({ ...options, viewerId: "owner", enabled: true }), { code: "UNAUTHORIZED" });
  await assert.rejects(f.caller("member").setPublicInvitePreview({ ...options, viewerId: "owner", enabled: true }), { code: "NOT_FOUND" });
  f.row.inviteToken = null;
  await assert.rejects(f.enable("owner", true), { code: "PRECONDITION_FAILED" });
  f.row.inviteToken = originalToken;
  assert.deepEqual(await f.enable("admin", true), { enabled: true });
  assert.equal((await f.caller("mod").getConversation(options)).publicInvitePreview, true);
  assert.equal((await f.caller("member").getConversation(options)).publicInvitePreview, undefined);
  assert.doesNotMatch(JSON.stringify(await f.caller("owner").getConversation(options)), /invitePreviewId/);
  f.row.type = "channel";
  f.row.isPublic = true;
  const former = await f.caller("left").getConversation(options);
  assert.equal(former.publicInvitePreview, undefined);
  assert.equal(former.inviteToken, null);
});

test("independent public ID cannot join; disabling and rotating retire the ID", async () => {
  const f = fixture();
  await f.enable("owner", true);
  const first = await readInvitePreviewMetadata(f.db, originalToken);
  assert.ok(first);
  assert.match(first.publicId, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(first.publicId, originalToken);
  await assert.rejects(f.caller("member").joinByInvite({ token: first.publicId }), { code: "NOT_FOUND" });
  await f.enable("owner", true);
  assert.deepEqual(await readInvitePreviewMetadata(f.db, originalToken), first);
  assert.ok(await isPublicInvitePreviewCurrent(f.db, first.publicId, first.name));
  await f.enable("owner", false);
  assert.equal(await readInvitePreviewMetadata(f.db, originalToken), null);
  assert.equal(await readPublicInvitePreview(f.db, first.publicId), null);
  assert.equal(await isPublicInvitePreviewCurrent(f.db, first.publicId), false);
  await f.enable("owner", true);
  const second = await readInvitePreviewMetadata(f.db, originalToken);
  assert.ok(second && second.publicId !== first.publicId);
  const renewed = await f.caller("mod").createInvite({ conversationId });
  assert.notEqual(renewed.token, originalToken);
  assert.equal(f.row.invitePreviewId, null);
  assert.equal(await readInvitePreviewMetadata(f.db, originalToken), null);
  assert.equal(await readPublicInvitePreview(f.db, second.publicId), null);
  assert.equal(await readInvitePreviewMetadata(f.db, renewed.token), null);
});

test("project chats cannot issue group codes or newly enable public previews; older previews can be disabled", async () => {
  const f = fixture();
  await f.enable("owner", true);
  f.linkProject();
  await assert.rejects(f.caller("owner").createInvite({ conversationId }), { code: "FORBIDDEN" });
  await assert.rejects(f.enable("owner", true), { code: "FORBIDDEN" });
  await assert.rejects(f.caller("member").joinByInvite({ token: originalToken }), { code: "NOT_FOUND" });
  assert.equal(f.row.inviteToken, originalToken);
  assert.deepEqual(await f.enable("owner", false), { enabled: false });
  assert.equal(f.row.invitePreviewId, null);
});

test("card output is bounded and metadata never fetches image blobs", async () => {
  const f = fixture();
  const avatar = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#345" } }).webp().toBuffer();
  f.assets.set("avatar", avatar);
  f.assets.set("banner", Buffer.alloc(262145));
  f.assets.set("other", avatar);
  await f.enable("owner", true);
  const lookup = (await readInvitePreviewMetadata(f.db, originalToken))!;
  assert.deepEqual(lookup, { publicId: f.row.invitePreviewId, name: "Example group" });
  assert.equal(f.reads().assetReads, 0);
  assert.deepEqual(await readPublicInvitePreview(f.db, lookup.publicId), {
    name: "Example group", avatar: new Uint8Array(avatar), banner: null,
  });
  assert.equal(f.reads().assetReads, 1);
  f.row.name = "New name";
  assert.equal(await isPublicInvitePreviewCurrent(f.db, lookup.publicId, lookup.name), false);
  assert.equal(f.reads().assetReads, 1);
  for (const unsafe of ["[NSFW] Example", "Invitation " + originalToken.toUpperCase(), ""]) {
    f.row.name = unsafe;
    assert.equal(await readInvitePreviewMetadata(f.db, originalToken), null);
    assert.equal(await readPublicInvitePreview(f.db, lookup.publicId), null);
  }
  assert.equal(f.reads().assetReads, 1);
  const before = f.reads().queries;
  assert.equal(await readInvitePreviewMetadata(f.db, lookup.publicId), null);
  assert.equal(await readPublicInvitePreview(f.db, originalToken), null);
  assert.equal(f.reads().queries, before);
  f.row.name = "Example group";
  f.unavailable();
  assert.equal(await readInvitePreviewMetadata(f.db, originalToken), null);
  assert.equal(await readPublicInvitePreview(f.db, lookup.publicId), null);
  assert.equal(await isPublicInvitePreviewCurrent(f.db, lookup.publicId), false);
});
