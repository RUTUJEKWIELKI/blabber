import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { notifyPostPublished } from "./notifications";

type Row = { recipientId: string; actorId: string; type: string; postId?: string | null };

function fakeDb(existing: Row[] = []) {
  const created: Row[] = [];
  const db = {
    notification: {
      createMany: async ({ data }: { data: Row[] }) => {
        created.push(...data);
        return { count: data.length };
      },
      findMany: async () => existing,
    },
    user: {
      findMany: async ({ where }: any) =>
        (where.username.in as string[]).map((username) => ({ id: `user-${username}` })),
    },
    post: {
      findUnique: async ({ where }: any) => ({ authorId: `author-of-${where.id}` }),
    },
  };
  return { db: db as never, created };
}

describe("notifyPostPublished", () => {
  test("notifies parent, quoted author and mentions once each", async () => {
    const { db, created } = fakeDb();
    await notifyPostPublished(db, {
      id: "post-1",
      authorId: "me",
      content: "hi @alice and @bob",
      parentId: "parent-1",
      quotedPostId: "quoted-1",
    });
    assert.deepEqual(
      created.map((row) => `${row.type}:${row.recipientId}`).sort(),
      ["MENTION:user-alice", "MENTION:user-bob", "QUOTE:author-of-quoted-1", "REPLY:author-of-parent-1"],
    );
    assert.ok(created.every((row) => row.postId === "post-1" && row.actorId === "me"));
  });

  test("skips recipients already notified (scheduled before the split / publish race)", async () => {
    const { db, created } = fakeDb([
      { recipientId: "author-of-parent-1", actorId: "me", type: "REPLY", postId: "post-1" },
      { recipientId: "user-alice", actorId: "me", type: "MENTION", postId: "post-1" },
    ]);
    await notifyPostPublished(db, {
      id: "post-1",
      authorId: "me",
      content: "hi @alice and @bob",
      parentId: "parent-1",
    });
    assert.deepEqual(
      created.map((row) => `${row.type}:${row.recipientId}`),
      ["MENTION:user-bob"],
    );
  });

  test("parent author is not double-notified as a mention; self never notified", async () => {
    const { db, created } = fakeDb();
    await notifyPostPublished(db, {
      id: "post-2",
      authorId: "user-alice",
      content: "@alice @bob",
      parentAuthorId: "user-bob",
    });
    assert.deepEqual(
      created.map((row) => `${row.type}:${row.recipientId}`),
      ["REPLY:user-bob"],
    );
  });
});
