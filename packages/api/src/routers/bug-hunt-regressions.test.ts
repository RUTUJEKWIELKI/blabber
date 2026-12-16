import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { t } from "../index";
import { notificationFixture } from "../../test/notification-fixture";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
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
