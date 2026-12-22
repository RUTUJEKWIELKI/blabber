import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { t } from "../index";
import { beta5Router } from "./beta5";
import { notificationRouter } from "./notification";

function inbox() {
  const { db: policy, posts, metadata, blocks } = notificationFixture(["public", "private", "reply"]);
  posts[2]!.parentId = "private";
  metadata[1]!.visibility = "onlyMe";
  blocks.push({ blockerId: "blocked", blockedId: "reader" });
  const now = new Date();
  const row = (id: string, actorId: string, postId: string | null) => ({
    id, actorId, postId, recipientId: "reader", type: postId ? "LIKE" : "FOLLOW",
    actor: { id: actorId, name: actorId, username: actorId, image: null },
    createdAt: now, readAt: null as Date | null,
  });
  const rows = [
    row("n1", "blocked", "public"), row("n2", "friend", "public"),
    row("n3", "friend", "private"), row("n4", "friend", "reply"),
    row("n5", "other", null), row("n6", "blocked", null),
  ];
  const marked: string[] = [];
  const db = {
    ...policy,
    notification: {
      findMany: async ({ where, include, cursor, take }: any) => {
        assert.equal(where.recipientId, "reader");
        assert.ok(!include?.post, "the only source of preview text is the policy projection");
        const visible = rows.filter(item => item.recipientId === where.recipientId &&
          (!where.type || item.type === where.type) &&
          (!where.OR || item.createdAt < where.OR[0].createdAt.lt ||
            (+item.createdAt === +where.OR[1].createdAt && item.id < where.OR[1].id.lt)) &&
          (!where.id?.in || where.id.in.includes(item.id)) &&
          (where.readAt !== null || !item.readAt));
        const start = cursor ? visible.findIndex(item => item.id === cursor.id) + 1 : 0;
        return visible.slice(start, start + (take ?? visible.length));
      },
      findFirst: async ({ where }: any) => rows.find(item => item.id === where.id && item.recipientId === where.recipientId &&
        (!where.type || item.type === where.type)),
      findUnique: async ({ where }: any) => rows.find(item => item.id === where.id),
      updateMany: async ({ where, data }: any) => {
        assert.equal(where.recipientId, "reader");
        assert.equal(where.readAt, null);
        const matches = rows.filter(item => item.recipientId === where.recipientId &&
          where.id.in.includes(item.id) && !item.readAt);
        for (const item of matches) item.readAt = data.readAt;
        marked.push(...matches.map(item => item.id));
        return { count: matches.length };
      },
    },
    notificationSnooze: { findMany: async () => [{ notificationId: "n3", snoozedUntil: new Date(+now + 3600000) }] },
    threadMute: { findMany: async () => [{ threadKey: "private", createdAt: now }] },
    notificationPref: { findUnique: async () => null },
    notificationDigest: {
      findFirst: async () => ({
        id: "digest", periodStart: new Date(+now - 86400000), periodEnd: now, createdAt: now,
        summary: { total: 99, topPostId: "private" },
      }),
    },
    savedSearch: {
      findMany: async () => [{ id: "search", userId: "reader", createdAt: new Date(0), query: "Visible" }],
    },
    searchAlert: {
      findMany: async () => [{ id: "alert", savedSearchId: "search", createdAt: now, query: "Visible", newCount: 99 }],
      findFirst: async () => null,
    },
  };
  const ctx = { db, session: { user: { username: "fixture_user", id: "reader" } } } as never;
  return {
    api: t.createCallerFactory(notificationRouter)(ctx),
    center: t.createCallerFactory(beta5Router)(ctx),
    rows, posts, metadata, blocks, marked,
  };
}

test("notification groups, cursor, counts and read operations use the current recipient policy", async () => {
  const { api, metadata, marked } = inbox();
  const page = await api.list({ limit: 1 });
  assert.equal(page.nextCursor, "n2");
  assert.deepEqual(page.items[0]?.groupActorNames, ["friend"]);
  assert.equal(page.items[0]?.groupCount, 1);
  assert.equal(page.items[0]?.post?.id, "public");
  assert.doesNotMatch(JSON.stringify(page), /not in snippets|blocked|private/);
  const next = await api.list({ limit: 1, cursor: page.nextCursor });
  assert.equal(next.items[0]?.id, "n5");
  assert.equal(next.nextCursor, null);
  assert.deepEqual(await api.unreadCount(), { count: 2 });
  metadata[0]!.visibility = "onlyMe";
  assert.deepEqual(await api.unreadCount(), { count: 1 });
  await assert.rejects(api.markRead({ id: "n2" }), { code: "NOT_FOUND" });
  assert.deepEqual(await api.markAllRead(), { updated: 1 });
  assert.deepEqual(marked, ["n5"]);
});

test("unread filtering respects visibility and paginates after the cursor has been read", async () => {
  const { api, rows } = inbox();
  // Explicit newest-first ordering, including two authorized rows with the same timestamp.
  const cursorRow = rows[1]!;
  const nextRow = { ...cursorRow, id: "n0", actorId: "other", actor: rows[4]!.actor };
  rows.splice(4, 0, nextRow);
  for (let index = 0; index < rows.length; index++) {
    rows[index]!.createdAt = new Date(Date.UTC(2026, 11, 21, 0, 0, 10 - index));
  }
  nextRow.createdAt = cursorRow.createdAt;
  const first = await api.list({ limit: 1, unreadOnly: true, type: "LIKE" });
  assert.equal(first.nextCursor, cursorRow.id);
  await api.markRead({ id: cursorRow.id });
  const next = await api.list({ limit: 1, unreadOnly: true, type: "LIKE", cursor: first.nextCursor });
  assert.deepEqual(next.items.map(item => item.id), ["n0"]);
  assert.equal(next.nextCursor, null);
  const unread = await api.list({ unreadOnly: true });
  assert.deepEqual(unread.items.map(item => item.id), ["n0", "n5"]);
});

test("restricted rows can't stall pagination or appear in continuation tokens", async () => {
  const { api, rows } = inbox();
  rows.unshift(...Array.from({ length: 60 }, (_, i) => ({ ...rows[2]!, id: "restricted-" + i })));
  const page = await api.list({ limit: 1 });
  assert.equal(page.items[0]?.id, "n2");
  assert.equal(page.nextCursor, "n2");
});

test("grouped center, snoozes, thread mutes, digest and saved searches discard stale permissions", async () => {
  const { center, posts } = inbox();
  const first = await center.notifCenter();
  assert.equal(first.groups.length, 2);
  assert.deepEqual(first.snoozed, []);
  assert.deepEqual(first.mutedThreads, []);
  assert.deepEqual(first.digest?.summary, { total: 2, byType: { LIKE: 1, FOLLOW: 1 }, topPostId: "public" });
  assert.equal(first.searchAlerts[0]?.newCount, 1);
  assert.doesNotMatch(JSON.stringify(first), /not in snippets|blocked|private/);
  posts[0]!.deletedAt = new Date();
  const next = await center.notifCenter();
  assert.equal(next.digest?.summary.topPostId, null);
  assert.equal(next.digest?.summary.total, 1);
  assert.deepEqual(next.searchAlerts, []);
  assert.equal(next.groups[0]?.type, "FOLLOW");
  await assert.rejects(center.notifSnooze({ id: "n2", hours: 2 }), { code: "NOT_FOUND" });
});

test("group reads authorize each supplied like and leave unrelated, newer and hidden events alone", async () => {
  const { api, rows, marked, metadata } = inbox();
  metadata[1]!.visibility = "public";
  const like = rows[1]!;
  rows.push(
    { ...like, id: "n7", actorId: "another" },
    { ...like, id: "n8", recipientId: "other" },
    { ...like, id: "n9", type: "REPLY" },
    { ...like, id: "later" },
  );
  const input = { id: "n2", alsoLikeIds: ["n1","n3","n5","n7","n7","n8","n9","unknown"] };
  assert.deepEqual(await api.markRead(input), { id: "n2" });
  assert.deepEqual(marked, ["n2", "n7"]);
  await api.markRead(input);
  assert.deepEqual(marked, ["n2", "n7"]);
  await assert.rejects(api.markRead({ id: "n8", alsoLikeIds: ["later"] }), { code: "NOT_FOUND" });
  await assert.rejects(api.markRead({ id: "n1", alsoLikeIds: ["later"] }), { code: "NOT_FOUND" });
  await assert.rejects(api.markRead({ id: "later", alsoLikeIds: Array(50).fill("n2") }), { code: "BAD_REQUEST" });
  await api.markRead({ id: "n5", alsoLikeIds: ["later"] });
  assert.deepEqual(marked, ["n2", "n7", "n5"]);
});

test("the account-only inbox checks only unique page actors and no post policy tables", async () => {
  const now = new Date();
  const events = ["alice", "bob", "alice"].map((actorId, i) => ({
    id: String(i), recipientId: "reader", type: "FOLLOW", actorId, postId: null,
    readAt: null, createdAt: now, actor: { id: actorId, name: actorId, image: null, username: null },
  }));
  let queries = 0;
  const db = {
    notification: { findMany: async ({ where }: any) => {
      assert.deepEqual(where, { recipientId: "reader", type: "FOLLOW" });
      return events;
    } },
    // These are the only three relationship reads on an account-only page.
    mutedUser: { findMany: async ({ where }: any) => {
      assert.deepEqual(where, { muterId: "reader", AND: { mutedId: { in: ["alice", "bob"] } } });
      queries++;
      return [];
    } },
    blockedUser: { findMany: async ({ where }: any) => {
      queries++;
      if (where.blockerId === "reader") {
        assert.deepEqual(where.AND.blockedId.in, ["alice", "bob"]);
        return [];
      }
      assert.equal(where.blockedId, "reader");
      assert.deepEqual(where.AND.blockerId.in, ["alice", "bob"]);
      return [{ blockerId: "bob" }];
    } },
  };
  const ctx = { db, session: { user: { username: "fixture_user", id: "reader" } } } as never;
  const page = await notificationRouter.createCaller(ctx).list({ type: "FOLLOW" });
  assert.deepEqual(page.items.map(({ actor }) => actor.id), ["alice", "alice"]);
  assert.equal(queries, 3);
});
