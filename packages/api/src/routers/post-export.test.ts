import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { accountRouter } from "./account";
import { safetyRouter } from "./safety";

function fixture() {
  const { db, metadata, blocks } = notificationFixture(["first", "second"]);
  const empty = { findMany: async () => [] };
  const writes: unknown[] = [];
  const context = {
    // Fresh sign-in: export requires step-up confirmation.
    session: {
      user: { username: "fixture_user", id: "reader" },
      session: { id: "session-reader", createdAt: new Date() },
    },
    db: {
      ...db, message: empty, story: empty, notification: empty,
      accountState: { ...empty, findUnique: async () => null },
      post: {
        findMany: async (args: any) => args.where.authorId
          ? [{ id: "own", content: "Own text", parentId: "first", quotedPostId: "second" }]
          : db.post.findMany(args),
      },
      bookmark: {
        findMany: async () => [{ postId: "second", note: "Own note" }],
        upsert: async (args: unknown) => writes.push(args),
      },
      like: { findMany: async () => [{ postId: "first" }, { postId: "second" }] },
    },
  } as never;
  return { metadata, blocks, writes, safety: safetyRouter.createCaller(context), account: accountRouter.createCaller(context) };
}

test("both personal archives retain own material without disclosing inaccessible IDs", async () => {
  const { metadata, blocks, safety, account } = fixture();
  metadata[1]!.visibility = "onlyMe";
  for (const router of [safety, account]) {
    const archive = await router.exportData();
    assert.deepEqual(archive.posts, [{ id: "own", content: "Own text", parentId: "first", quotedPostId: null }]);
    assert.deepEqual(archive.bookmarks, [{ postId: null, note: "Own note" }]);
    assert.deepEqual(archive.likes, [{ postId: "first" }, { postId: null }]);
  }
  blocks.push({ blockerId: "writer", blockedId: "reader" });
  assert.equal((await account.exportData()).posts[0]?.parentId, null);
  assert.equal((await safety.exportData()).likes[0]?.postId, null);
});

test("bookmark notes require current post access before upsert", async () => {
  const { safety, metadata, writes } = fixture();
  const save = () => safety.setBookmarkMeta({ postId: "first", note: "Own note" });
  assert.deepEqual(await save(), { saved: true });
  metadata[0]!.visibility = "onlyMe";
  await assert.rejects(save, { code: "NOT_FOUND" });
  assert.equal(writes.length, 1);
});
