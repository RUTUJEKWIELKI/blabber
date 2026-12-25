import assert from "node:assert/strict";
import { test } from "node:test";
import { chatRouter } from "./chat";
import { etap1Router } from "./etap1";

const conversationId = "synthetic-native";
const viewerId = "synthetic-reader";
const cutoff = new Date("2026-01-02T00:00:00Z");
const before = new Date("2026-01-01T00:00:00Z");
const after = new Date("2026-01-03T00:00:00Z");

function fixture(options: { status?: string; access?: boolean[]; closed?: boolean; markerAbsentInitially?: boolean } = {}) {
  const calls: unknown[] = [];
  let checked = 0;
  let firstMarkerRead = true;
  let mediaReads = 0;
  let mutations = 0;
  const conversation = {
    id: conversationId, type: "group", name: "Synthetic group", isPublic: false,
    plaintextWritesClosed: options.closed ?? true, createdAt: before, lastMessageAt: after,
  };
  const membership = { conversationId, userId: viewerId, status: options.status ?? "active", role: "member",
    user: { id: viewerId, name: "Viewer", chatReadReceipts: true }, lastReadAt: before, conversation };
  const sample = {
    id: "archive", conversationId, senderId: "peer", createdAt: before, content: "OLD-CANARY https://example.test/",
    deletedAt: null, scheduledAt: null as Date | null, expiresAt: null,
    mediaUrl: "https://example.test/fixture.png", mediaType: "image", mediaName: "synthetic.png",
    replyTo: null as object | null,
  };
  // Deliberately ignore DB where conditions to exercise the final native
  // response filter, including a forged post-cutoff row and reply excerpt.
  const messages = [
    { ...sample, replyTo: { ...sample, id: "future-reply", createdAt: after, content: "POST-CUTOFF-REPLY" } },
    { ...sample, id: "future", createdAt: after, content: "POST-CUTOFF-CANARY" },
    { ...sample, id: "scheduled", scheduledAt: after, content: "POST-CUTOFF-SCHEDULE" },
  ];
  const db = {
    nativeMlsCutover: { findMany: async () => [] },
    $queryRaw: async () => {
      if (firstMarkerRead && options.markerAbsentInitially) {
        firstMarkerRead = false;
        return [];
      }
      firstMarkerRead = false;
      return [{ conversationId, archiveClosedAt: cutoff, transport: "native", allowed: options.access?.[checked++] ?? true }];
    },
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    conversation: { findUnique: async () => conversation },
    conversationParticipant: {
      findUnique: async () => membership,
      findMany: async () => [membership],
      update: async () => { mutations++; },
    },
    message: {
      findMany: async (args: unknown) => { calls.push(args); return messages; },
      count: async () => 1,
    },
    messageMeta: { findMany: async () => { mediaReads++; return []; } },
    favoriteMessage: { findMany: async () => messages.map(message => ({ message })) },
    participantSync: { findMany: async () => { throw Error("closed sync must not read legacy receipts"); }, upsert: async () => { mutations++; } },
  };
  const ctx = { db, session: { user: { id: viewerId, username: "archive_fixture" } } } as never;
  return { chat: chatRouter.createCaller(ctx), sync: etap1Router.createCaller(ctx), calls,
    mediaReads: () => mediaReads, mutations: () => mutations };
}

test("immutable native marker wins even with legacy flag off and a stale unfenced summary", async () => {
  const f = fixture({ closed: false, markerAbsentInitially: true });
  const result = await f.chat.getConversation({ conversationId });
  assert.equal(result.transport, "native");
  assert.equal(result.plaintextWritesClosed, true);
  // Marker was unknown before batched reads; no stale plaintext preview.
  assert.equal(result.legacyArchiveVisible, false);
  assert.equal(result.lastMessage, null);
  assert.equal(result.lastMessageAt, null);
  assert.equal(result.unreadCount, 0);
});

test("native archive checks fixed cutoff in the query and again before projecting content", async () => {
  const f = fixture();
  const result = await f.chat.gallery({ conversationId, kind: "media" });
  assert.deepEqual(result.items.map(item => item.id), ["archive"]);
  assert.equal(result.items[0]?.replyTo, null);
  assert.ok(result.items[0]?.content?.includes("OLD-CANARY"));
  const predicates = (f.calls[0] as { where: { AND: Array<{ OR: unknown[] }> } }).where.AND[2]!.OR;
  const native = predicates[2] as { createdAt: unknown; OR: unknown; conversation: unknown };
  assert.deepEqual(native.createdAt, { lte: cutoff });
  assert.deepEqual(native.OR, [{ scheduledAt: null }, { scheduledAt: { lte: cutoff } }]);
  assert.ok(JSON.stringify(native.conversation).includes("archiveMemberIds"));
  assert.ok(JSON.stringify(native.conversation).includes("blockedBy"));
  // Other collection paths also apply the final cutoff.
  assert.deepEqual((await f.chat.listFavorites()).items.map(item => item.id), ["archive"]);
  assert.deepEqual((await f.chat.searchMessages({ conversationId, query: "CANARY" })).items.map(item => item.id), ["archive"]);
});

test("a native archive permission revoked during URL resolution drops rows, cursors and receipt summaries", async () => {
  const f = fixture({ access: [true, false] });
  assert.deepEqual((await f.chat.gallery({ conversationId, kind: "media" })).items, []);
  assert.equal(f.mediaReads(), 1);
  const listings = fixture({ access: [true, false] });
  const row = (await listings.chat.listConversations()).items[0]!;
  assert.equal(row.transport, "native");
  assert.equal(row.legacyArchiveVisible, false);
  assert.equal(row.lastMessage, null);
  assert.equal(row.lastMessageAt, null);
  assert.equal(row.unreadCount, 0);
  assert.equal(row.participants.find(p => p.id !== viewerId)?.lastReadAt ?? null, null);
  const count = fixture({ access: [true, false] });
  assert.deepEqual(await count.chat.unreadCount(), { count: 0 });
});

test("native archives disclose no legacy sync receipts and unauthorized read marks are inert", async () => {
  const f = fixture({ access: [false, false] });
  assert.deepEqual(await f.sync.syncState({ conversationId }), { items: [] });
  await f.sync.markDelivered({ conversationId });
  await f.chat.markRead({ conversationId });
  assert.equal(f.mutations(), 0);
});
