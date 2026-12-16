import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { t } from "../index";
import { notificationFixture } from "../../test/notification-fixture";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { socialRouter } from "./social";
import { userRouter } from "./user";

/**
 * Regressions from the 2026-12-14 backend bug hunt:
 * - toggle endpoints must survive concurrent identical requests
 *   (P2002 used to surface as a 500),
 * - a future-scheduled post must not notify (the payload leaks its
 *   content) until it is published,
 * - private accounts' follower/following lists are not readable by
 *   non-followers,
 * - notification payloads never carry a scheduled post's content.
 */

const p2002 = () => Object.assign(new Error("unique violation"), { code: "P2002" });

function baseDb(overrides: Record<string, unknown> = {}) {
  return {
    $transaction<T>(run: (tx: unknown) => Promise<T>) {
      return run(this);
    },
    postMetaSocial: { create: async ({ data }: { data: unknown }) => data },
    user: {
      findUnique: async ({ select }: any) =>
        select?.isPrivate ? { isPrivate: true } : { suspendedUntil: null },
      findMany: async () => [],
    },
    notification: {
      createMany: async () => ({ count: 0 }),
      findMany: async () => [],
    },
    postMetaSocial: {
      create: async ({ data }: { data: unknown }) => data,
      findUnique: async () => null,
    },
    $transaction(run: (tx: unknown) => Promise<unknown>) { return run(this); },
    ...overrides,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function caller(router: never, db: unknown, viewerId: string): any {
  return t.createCallerFactory(router)({ db, session: { user: { id: viewerId } } } as never);
}

describe("toggle race safety", () => {
  test("toggleLike: concurrent create (P2002) answers liked, notifies once total", async () => {
    let notifications = 0;
    const empty = { findMany: async () => [] };
    const db = baseDb({
      mutedUser: empty, blockedUser: empty, hiddenPost: empty, follow: empty,
      accountState: empty, accountDeletion: empty, friendship: empty, friendListMember: empty,
      postMetaSocial: { findMany: async () => [{ postId: "post-1", authorId: "author-1", visibility: "public" }] },
      post: {
        findUnique: async () => ({ id: "post-1", authorId: "author-1", deletedAt: null, moderation: null }),
        findMany: async () => [{
          id: "post-1", authorId: "author-1", author: { isPrivate: false }, content: "Published",
          parentId: null, deletedAt: null, scheduledAt: null, moderation: null,
        }],
      },
      like: {
        findUnique: async () => null,
        create: async () => {
          throw p2002();
        },
        count: async () => 1,
      },
      notification: {
        createMany: async () => {
          notifications += 1;
          return { count: 1 };
        },
        findMany: async () => [],
      },
    });
    const api = caller(postRouter as never, db, "viewer-like-race");
    assert.deepEqual(await api.toggleLike({ id: "post-1" }), { liked: true, likeCount: 1 });
    assert.equal(notifications, 0, "the losing request must not re-notify");
  });

  test("toggleFollow: concurrent create (P2002) answers following", async () => {
    const db = baseDb({
      user: {
        findUnique: async ({ select }: any) =>
          select?.isPrivate ? { id: "target-1", isPrivate: false } : { suspendedUntil: null },
        findMany: async () => [],
      },
      accountState: { findMany: async () => [] },
      accountDeletion: { findMany: async () => [] },
      blockedUser: { findMany: async () => [] },
      follow: {
        findMany: async () => [],
        findUnique: async () => null,
        create: async () => {
          throw p2002();
        },
        count: async () => 3,
      },
    });
    const api = caller(userRouter as never, db, "viewer-follow-race");
    assert.deepEqual(await api.toggleFollow({ userId: "target-1" }), {
      following: true,
      requested: false,
      followerCount: 3,
    });
  });
});

function createdPostRow(scheduledAt: Date | null) {
  return {
    id: "post-new",
    content: "hello @alice",
    parentId: null,
    createdAt: new Date(),
    editedAt: null,
    pinnedAt: null,
    scheduledAt,
    viewCount: 0,
    imageUrl: null,
    imageAlt: null,
    linkUrl: null,
    linkTitle: null,
    linkDescription: null,
    linkImage: null,
    quotedPost: null,
    pollOptions: [],
    pollVotes: [],
    pollEndsAt: null,
    author: { id: "author-2", name: "Author", username: "author", image: null, isPrivate: false },
    _count: { likes: 0, replies: 0, reposts: 0, quotes: 0 },
    likes: [],
    reposts: [],
    bookmarks: [],
  };
}

describe("scheduled post notifications", () => {
  test("future-scheduled post sends no notifications at creation", async () => {
    const created: unknown[] = [];
    const future = new Date(Date.now() + 60 * 60_000);
    const db = baseDb({
      post: { create: async () => createdPostRow(future) },
      user: {
        findUnique: async () => ({ suspendedUntil: null }),
        findMany: async () => [{ id: "user-alice" }],
      },
      notification: {
        createMany: async ({ data }: any) => {
          created.push(...data);
          return { count: data.length };
        },
        findMany: async () => [],
      },
    });
    const api = caller(postRouter as never, db, "author-2");
    await api.create({ content: "hello @alice", meta: { visibility: "public" }, scheduledAt: future.toISOString() });
    assert.deepEqual(created, []);
  });

  test("immediately-published post notifies mentions at creation", async () => {
    const created: Array<{ type: string; recipientId: string }> = [];
    const { db: policy } = notificationFixture(["post-new"], "author-2");
    const db = baseDb({
      ...policy,
      post: { ...policy.post, create: async () => createdPostRow(null) },
      user: {
        findUnique: async () => ({ suspendedUntil: null }),
        findMany: async () => [{ id: "user-alice" }],
      },
      notification: {
        createMany: async ({ data }: any) => {
          created.push(...data);
          return { count: data.length };
        },
        findMany: async () => [],
      },
    });
    const api = caller(postRouter as never, db, "author-2");
    await api.create({ content: "hello @alice", meta: { visibility: "public" } });
    assert.deepEqual(
      created.map((row) => `${row.type}:${row.recipientId}`),
      ["MENTION:user-alice"],
    );
  });

  test("notification list hides content of a future-scheduled post", async () => {
    const { db: policy, posts } = notificationFixture(["post-secret"], "a");
    posts[0]!.scheduledAt = new Date(Date.now() + 60 * 60_000);
    const db = baseDb({
      ...policy,
      notification: {
        findMany: async () => [{
          id: "n1", type: "MENTION", postId: "post-secret", actorId: "a",
          actor: { id: "a", name: "A", username: "a", image: null },
          readAt: null, createdAt: new Date(),
        }],
      },
    });
    const api = caller(notificationRouter as never, db, "viewer-notif");
    assert.deepEqual(await api.list({ limit: 20 }), { items: [], nextCursor: null });
  });
});

describe("private account follow lists", () => {
  function privateDb(viewerFollows: boolean) {
    return baseDb({
      user: { findUnique: async () => ({ id: "owner-private", isPrivate: true, suspendedUntil: null }) },
      accountState: { findMany: async () => [] },
      accountDeletion: { findMany: async () => [] },
      blockedUser: { findMany: async () => [] },
      mutedUser: { findMany: async () => [] },
      $queryRaw: async () => [],
      follow: {
        findUnique: async () => (viewerFollows ? { followerId: "viewer" } : null),
        findMany: async (args: any) => {
          if (!args.include) return viewerFollows ? [{ followingId: "owner-private" }] : [];
          const person = {
            id: "person-1",
            isPrivate: false,
            suspendedUntil: null,
            name: "Person",
            username: "person",
            image: null,
            bio: null,
            _count: { followers: 1, posts: 2 },
          };
          return [{ follower: person, following: person }];
        },
      },
    });
  }

  test("non-follower cannot read followers or following of a private account", async () => {
    const api = caller(userRouter as never, privateDb(false), "viewer-private-1");
    assert.deepEqual(await api.followers({ userId: "owner-private" }), { items: [], nextOffset: null });
    assert.deepEqual(await api.following({ userId: "owner-private" }), { items: [], nextOffset: null });
  });

  test("follower can read the lists", async () => {
    const api = caller(userRouter as never, privateDb(true), "viewer-private-2");
    assert.equal((await api.followers({ userId: "owner-private" })).items[0]?.id, "person-1");
    assert.equal((await api.following({ userId: "owner-private" })).items[0]?.id, "person-1");
  });
});

describe("publication audience", () => {
  function transactionFixture({ owned = true, failMeta = false } = {}) {
    const events: string[] = [];
    let visibleRows = 0;
    let committedMeta: { visibility: string; spoiler: boolean; contentWarning: string | null } | null = null;
    const db = baseDb({
      user: {
        findUnique: async () => ({ suspendedUntil: null }),
        findMany: async () => [{ id: "alice" }],
      },
      post: { create: async () => { throw new Error("metadata publication must not write outside the transaction"); } },
      notification: { createMany: async () => { events.push("notify"); }, findMany: async () => [] },
      postMetaSocial: { findUnique: async () => { events.push("read-committed-meta"); return committedMeta; } },
      $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
        let pendingRows = 0;
        let pendingMeta: typeof committedMeta = null;
        const result = await run({
          friendList: { findFirst: async ({ where }: { where: { ownerId: string; id: string } }) => {
            events.push("check-list");
            assert.deepEqual(where, { ownerId: "author-2", id: "list-1" });
            return owned ? { id: where.id } : null;
          } },
          post: { create: async () => { pendingRows++; events.push("insert-post"); return createdPostRow(null); } },
          postMetaSocial: { create: async ({ data }: { data: NonNullable<typeof committedMeta> }) => {
            events.push("insert-meta");
            if (failMeta) throw new Error("simulated metadata failure");
            pendingMeta = data;
            return data;
          } },
        });
        visibleRows += pendingRows;
        committedMeta = pendingMeta;
        events.push("commit");
        return result;
      },
    });
    return { api: caller(postRouter as never, db, "author-2"), events, visibleRows: () => visibleRows };
  }

  test("restricted post and its selected list commit together, with no mention preview", async () => {
    const fixture = transactionFixture();
    const result = await fixture.api.create({ content: "hello @alice", meta: { visibility: "list", friendsListId: "list-1" } });
    assert.equal(result.social.visibility, "list");
    assert.equal(result.social.friendsListId, "list-1");
    assert.equal(fixture.visibleRows(), 1);
    assert.deepEqual(fixture.events, ["check-list", "insert-post", "insert-meta", "commit", "read-committed-meta"]);
  });

  test("metadata failure cannot leave a public post behind", async () => {
    const fixture = transactionFixture({ failMeta: true });
    await assert.rejects(fixture.api.create({ content: "hello @alice", meta: { visibility: "onlyMe" } }));
    assert.equal(fixture.visibleRows(), 0);
    assert.deepEqual(fixture.events, ["insert-post", "insert-meta"]);
  });

  test("a list must belong to the author; denial writes nothing", async () => {
    const fixture = transactionFixture({ owned: false });
    await assert.rejects(
      fixture.api.create({ content: "hello", meta: { visibility: "list", friendsListId: "list-1" } }),
      { code: "BAD_REQUEST" },
    );
    assert.equal(fixture.visibleRows(), 0);
    assert.deepEqual(fixture.events, ["check-list"]);
  });

  test("unknown audience fields and a conflicting list id are rejected by input validation", async () => {
    const fixture = transactionFixture();
    await assert.rejects(fixture.api.create({ content: "hello", meta: { visibility: "public", friendsListId: "list-1" } }), { code: "BAD_REQUEST" });
    await assert.rejects(fixture.api.create({ content: "hello", meta: { visibility: "onlyMe", authorId: "anyone" } }), { code: "BAD_REQUEST" });
    assert.deepEqual(fixture.events, []);
  });
});

test("notification previews recheck the current audience, warning and reply parent's access", async () => {
  const post = (id: string, parentId: string | null = null) => ({
    id, authorId: "writer", content: "sample note", parentId, scheduledAt: null, deletedAt: null,
    moderation: null, author: { isPrivate: false, suspendedUntil: null },
  });
  const rows = [
    { ...post("public"), parent: null },
    { ...post("restricted"), parent: null },
    { ...post("warned"), parent: null },
    { ...post("reply", "restricted"), parent: post("restricted") },
    { ...post("no-marker"), parent: null },
  ];
  const empty = { findMany: async () => [] };
  const db = baseDb({
    user: { findUnique: async () => ({ mutedWords: [], suspendedUntil: null }) },
    mutedUser: empty, blockedUser: empty, hiddenPost: empty, follow: empty,
    friendship: empty, friendListMember: empty, accountState: empty, accountDeletion: empty,
    threadMute: empty,
    post: { findMany: async () => rows },
    notification: { findMany: async () => rows.map((row) => ({
      id: "notification-" + row.id, actorId: "writer", postId: row.id,
      actor: { id: "writer", name: "Writer" }, type: "MENTION",
      post: row, readAt: null, createdAt: new Date(),
    })) },
    postMetaSocial: { findMany: async () => [
      { postId: "public", authorId: "writer", visibility: "public" },
      { postId: "restricted", authorId: "writer", visibility: "onlyMe" },
      { postId: "warned", authorId: "writer", visibility: "public", contentWarning: "Sensitive topic" },
    ] },
  });
  const result = await caller(notificationRouter as never, db, "notification-viewer").list({ limit: 20 });
  assert.deepEqual(result.items.map((row: { post: { id: string } | null }) => row.post?.id ?? null),
    ["public"]);
});

test("an article writes its metadata inside the publication transaction", async () => {
  let committed = false;
  const db = baseDb({
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const result = await run({
        post: { create: async () => ({ id: "article-test" }) },
        postMetaSocial: { create: async ({ data }: { data: Record<string, unknown> }) => {
          assert.equal(data.visibility, "onlyMe");
          assert.equal(data.kind, "article");
          throw Error("metadata write failed");
        } },
      });
      committed = true;
      return result;
    },
  });
  await assert.rejects(caller(socialRouter as never, db, "article-test-owner")
    .createArticle({ title: "Test", content: "Private article", visibility: "onlyMe" }));
  assert.equal(committed, false);
});
