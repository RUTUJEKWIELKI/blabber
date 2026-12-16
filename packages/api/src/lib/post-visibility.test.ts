import assert from "node:assert/strict";
import { test } from "node:test";

import {
  VISIBLE_POST_WHERE,
  filterVisiblePosts,
  invisiblePostIds,
  isPostVisible,
  nextFeedCursor,
  trashExpiresAt,
  trashPurgeCutoff,
  withVisiblePost,
} from "./post-visibility";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/post-visibility.test.ts

test("VISIBLE_POST_WHERE filters soft-deleted and admin-hidden", () => {
  assert.deepEqual(VISIBLE_POST_WHERE, { deletedAt: null, moderation: { is: null } });
  assert.deepEqual(withVisiblePost({ parentId: null }), {
    parentId: null,
    deletedAt: null,
    moderation: { is: null },
  });
});

test("isPostVisible reads marker fields", () => {
  assert.equal(isPostVisible({ deletedAt: null, moderation: null }), true);
  assert.equal(isPostVisible({ deletedAt: new Date(), moderation: null }), false);
  assert.equal(isPostVisible({ deletedAt: null, moderation: { postId: "p1" } }), false);
  assert.equal(isPostVisible(null), false);
  assert.equal(isPostVisible(undefined), false);
});

test("trash retention is 30 days both ways", () => {
  const deletedAt = new Date("2026-12-01T00:00:00Z");
  assert.equal(trashExpiresAt(deletedAt).toISOString(), "2026-12-31T00:00:00.000Z");
  assert.equal(
    trashPurgeCutoff(new Date("2026-12-31T00:00:00Z")).toISOString(),
    "2026-12-01T00:00:00.000Z",
  );
});

function fakeDb(hiddenIds: string[], deletedIds: string[]) {
  return {
    postModeration: {
      findMany: async ({ where }: never) =>
        hiddenIds
          .filter((id) => (where as { postId: { in: string[] } }).postId.in.includes(id))
          .map((postId) => ({ postId })),
    },
    post: {
      findMany: async ({ where }: never) =>
        deletedIds
          .filter((id) => (where as { id: { in: string[] } }).id.in.includes(id))
          .map((id) => ({ id })),
    },
  };
}

test("invisiblePostIds unions hidden and deleted, dedupes input", async () => {
  const db = fakeDb(["h1"], ["d1", "h1"]);
  assert.deepEqual([...(await invisiblePostIds(db, ["a", "h1", "d1", "h1"]))].sort(), [
    "d1",
    "h1",
  ]);
  assert.deepEqual([...(await invisiblePostIds(db, []))], []);
});

test("invisiblePostIds fails closed when lifecycle reads fail", async () => {
  const db = {
    postModeration: {
      findMany: async () => {
        throw new Error("table does not exist");
      },
    },
    post: { findMany: async () => [] },
  };
  assert.deepEqual([...(await invisiblePostIds(db, ["x"]))], ["x"]);
});

test("filterVisiblePosts drops hidden/deleted, keeps marker-carrying rows", async () => {
  const db = fakeDb(["h1"], ["d1"]);
  const posts = [
    { id: "a" },
    { id: "h1" },
    { id: "d1" },
    { id: "b", deletedAt: null, moderation: null },
    { id: "c", deletedAt: new Date(), moderation: null },
  ];
  assert.deepEqual(
    (await filterVisiblePosts(db, posts)).map((post) => post.id),
    ["a", "b"],
  );
});

test("nextFeedCursor: all-filtered page still advances past the scanned window", () => {
  // Regression: muted/visibility filtering emptied the page while older
  // posts existed; a null cursor stranded them.
  assert.equal(
    nextFeedCursor({ scannedIds: ["a", "b", "c"], visibleIds: [], limit: 2, hasMore: true }),
    "c",
  );
  // Short page: every scanned row was returned or filtered.
  assert.equal(
    nextFeedCursor({ scannedIds: ["a", "b", "c"], visibleIds: ["a"], limit: 2, hasMore: true }),
    "c",
  );
  // More survivors than the page: cursor at the last returned row.
  assert.equal(
    nextFeedCursor({ scannedIds: ["a", "b", "c"], visibleIds: ["a", "b", "c"], limit: 2, hasMore: true }),
    "b",
  );
  assert.equal(
    nextFeedCursor({ scannedIds: ["a"], visibleIds: ["a"], limit: 2, hasMore: false }),
    null,
  );
});
