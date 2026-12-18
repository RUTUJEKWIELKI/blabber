import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { notify, notifyPostPublished } from "./notifications";

type Row = { recipientId: string; actorId: string; type: string; postId?: string | null };

function fakeDb(existing: Row[] = []) {
  const created: Row[] = [];
  const { db: policy } = notificationFixture(["post-1", "post-2"], "me");
  const db = {
    ...policy,
    notification: {
      createMany: async ({ data }: { data: Row[] }) => {
        created.push(...data);
        return { count: data.length };
      },
      findMany: async () => existing,
    },
    user: {
      ...policy.user,
      findMany: async ({ where }: any) =>
        (where.username.in as string[]).map((username) => ({ id: `user-${username}` })),
    },
    post: {
      ...policy.post,
      findUnique: async ({ where }: any) => ({ authorId: `author-of-${where.id}` }),
    },
  };
  return { db: db as never, created };
}

describe("notifyPostPublished", () => {
  test("standalone posts without a real mention skip all notification I/O", async () => {
    const accesses: PropertyKey[] = [];
    const db = new Proxy({}, { get: (_, key) => { accesses.push(key); } });
    for (const content of ["A normal update", "hello@example.test", "Hi @ab"]) {
      await notifyPostPublished(db as never, {
        id: "post-1", authorId: "me", content, parentId: null, quotedPostId: null,
      });
    }
    assert.deepEqual(accesses, []);
  });

  test("a single mention, reply or quote still notifies, including pre-resolved authors", async () => {
    for (const [source, expected] of [
      [{ content: "@Alice" }, "MENTION:user-alice"],
      [{ parentId: "parent" }, "REPLY:author-of-parent"],
      [{ quotedPostId: "quoted" }, "QUOTE:author-of-quoted"],
      [{ parentAuthorId: "alice" }, "REPLY:alice"],
      [{ quotedAuthorId: "bob" }, "QUOTE:bob"],
    ] as const) {
      const { db, created } = fakeDb();
      await notifyPostPublished(db, { id: "post-1", authorId: "me", content: "Hello", ...source });
      assert.deepEqual(created.map(row => `${row.type}:${row.recipientId}`), [expected]);
    }
  });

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


test("mention creation checks the recipient and fails closed if policy cannot be established", async () => {
  const { db, blocks, metadata } = notificationFixture();
  const created: Row[] = [];
  const store = {
    ...db,
    notification: { createMany: async ({ data }: { data: Row[] }) => created.push(...data) },
  };
  const send = () => notify(store as never, {
    actorId: "writer", postId: "p1", type: "MENTION", recipientIds: ["reader", "blocked", "reader", "writer"],
  });
  blocks.push({ blockerId: "writer", blockedId: "blocked" });
  await send();
  assert.deepEqual(created.map(row => row.recipientId), ["reader"]);
  metadata[0]!.visibility = "onlyMe";
  await send();
  metadata[0]!.visibility = "public";
  metadata[0]!.spoiler = true;
  await send();
  metadata.length = 0;
  await send();
  store.blockedUser.findMany = async () => { throw new Error("Policy unavailable"); };
  await send();
  assert.equal(created.length, 1);
});
