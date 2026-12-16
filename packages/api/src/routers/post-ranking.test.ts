import assert from "node:assert/strict";
import { test } from "node:test";

import { rankFeed, rankTrendingTags } from "../lib/feed-ranking";
import { postRouter } from "./post";

const now = new Date("2026-12-15T12:00:00Z");
const recommended = {
  mode: "recommended" as const, now,
  followingIds: new Set(["friend"]), followedTags: new Set(["art", "music"]),
};

function post(id: string, authorId = id, ageHours = 0, content = "", likes = 0) {
  return {
    id, content, authorId, createdAt: new Date(+now - ageHours * 3_600_000),
    author: { id: authorId, name: authorId, isPrivate: false },
    parentId: null, scheduledAt: null, deletedAt: null, moderation: null,
    _count: { likes, replies: 0, reposts: 0, quotes: 0 },
    likes: [], reposts: [], bookmarks: [], quotedPost: null,
  };
}

function ids(rows: readonly { id: string }[]) {
  return rows.map(({ id }) => id);
}

test("recommended uses explicit follows and one exact topic boost, not prefixes or tag stuffing", () => {
  const posts = [
    post("z", "z", 0, "#article"), post("c", "c", 1, "#art #music #art"),
    post("a", "a", 0, "#ART"), post("b", "friend", 2),
  ];
  assert.deepEqual(ids(rankFeed(posts, recommended)), ["b", "a", "c", "z"]);
  assert.deepEqual(ids(posts), ["z", "c", "a", "b"], "do not mutate cursor order");
});

test("diminishing returns and age bound viral posts; weekly ignores follow affinity", () => {
  const posts = [post("old", "friend", 37, "#Art", 1_000_000), post("fresh")];
  assert.deepEqual(ids(rankFeed(posts, recommended)), ["fresh", "old"]);
  const weekly = { mode: "weekly" as const, now };
  assert.deepEqual(ids(rankFeed(posts, weekly)), ["old", "fresh"]);
  assert.deepEqual(ids(rankFeed([post("a", "friend"), post("z")], weekly)), ["z", "a"]);
});

test("ties are deterministic and author repetition is penalized without losing posts", () => {
  const posts = [post("b", "one"), post("a", "other"), post("c", "one")];
  for (const input of [posts, [...posts].reverse()]) {
    assert.deepEqual(ids(rankFeed(input, recommended)), ["c", "a", "b"]);
  }
  assert.deepEqual(ids(rankFeed([post("a", "one"), post("b", "one")], recommended)), ["b", "a"]);
  assert.deepEqual(rankFeed([], recommended), []);
});

test("trends favor distinct authors, count posts not repeated tags, and break ties lexically", () => {
  const posts = [
    post("1", "x", 0, "#solo #solo #B #a"), post("2", "x", 0, "#solo"),
    post("3", "x", 0, "#solo"), post("4", "y", 0, "#a #b"),
  ];
  assert.deepEqual(rankTrendingTags(posts), [
    { tag: "a", count: 2 }, { tag: "b", count: 2 }, { tag: "solo", count: 3 },
  ]);
});

// Execute the actual protected procedures. The fixture emulates only
// chronological cursor+take; it deliberately leaves audience checks to
// the router, including the to-one quote that SQL cannot filter.
type Query = {
  take?: number;
  cursor?: { id: string };
  orderBy?: unknown;
  where: { AND?: unknown[]; deletedAt?: unknown };
};

function feedCaller(rows: readonly { id: string }[]) {
  const queries: Query[] = [];
  const empty = { findMany: async () => [] };
  const db = {
    user: { ...empty, findUnique: async () => ({ mutedWords: ["quiet"], suspendedUntil: null }) },
    mutedUser: { findMany: async () => [{ mutedId: "muted" }] },
    blockedUser: {
      findMany: async ({ where }: { where: { blockedId?: string } }) =>
        where.blockedId ? [{ blockerId: "blocker" }] : [{ blockedId: "blocked" }],
    },
    hiddenPost: { findMany: async () => [{ postId: "hidden" }] },
    follow: { findMany: async () => ["friend", "muted"].map((followingId) => ({ followingId })) },
    followedHashtag: { findMany: async () => [{ tag: "art" }] },
    friendship: empty, friendListMember: empty, postModeration: empty,
    postMetaSocial: { findMany: async () => [
      { postId: "only", visibility: "onlyMe" }, { postId: "spoiler", spoiler: true },
      { postId: "warning", contentWarning: "Sensitive" },
    ] },
    post: {
      findMany: async (query: Query) => {
        if (query.where.deletedAt) return []; // invisiblePostIds lookup
        queries.push(query);
        const start = query.cursor ? rows.findIndex((row) => row.id === query.cursor?.id) + 1 : 0;
        return rows.slice(start, start + (query.take ?? rows.length));
      },
    },
  };
  return {
    queries,
    api: postRouter.createCaller({ db, session: { user: { id: "reader" } } } as never),
  };
}

test("the chronological boundary, not the last displayed item, carries over to the next page", async () => {
  const rows = [post("d"), post("c", "friend"), post("b", "b", 0, "#Art"), post("a")];
  const { api, queries } = feedCaller(rows);
  const first = await api.list({ limit: 2, sort: "recommended" });
  assert.deepEqual(ids(first.items), ["c", "d"]);
  assert.equal(first.nextCursor, "c");
  rows[0]!._count.likes = 1_000;
  const second = await api.list({ limit: 2, sort: "recommended", cursor: first.nextCursor });
  assert.deepEqual(ids(second.items), ["b", "a"]);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(queries.map((q) => q.take), [3, 3]);
  assert.deepEqual(queries[0]?.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.deepEqual(ids((await api.list({ limit: 2 })).items), ["d", "c"], "default remains latest");
});

test("Following stays chronological, intersects exclusions, and matches whole hashtags", async () => {
  const rows = [post("d", "d", 0, "#Article"), post("c", "muted"), post("b", "b", 0, "#art"), post("a", "friend")];
  const { api, queries } = feedCaller(rows);
  const result = await api.list({ following: true, sort: "recommended" });
  assert.deepEqual(ids(result.items), ["b", "a"]);
  assert.deepEqual(queries[0]?.where.AND?.[1], { authorId: { notIn: ["muted", "blocked", "blocker"] } });
});

test("invisible rows and quotes are filtered before ranking; an empty page still advances", async () => {
  const privatePost = post("private");
  privatePost.author.isPrivate = true;
  const hidden = [
    post("only"), post("hidden"), post("blocked"), post("blocker"), post("muted"),
    privatePost, post("word", "x", 0, "QUIET"), { ...post("future"), scheduledAt: new Date("2999-01-01") },
    { ...post("removed"), deletedAt: now }, { ...post("moderated"), moderation: { postId: "moderated" } },
  ];
  const quoted = [...hidden, post("warning"), post("spoiler"), post("safe")]
    .map((quotedPost) => ({ ...post("q-" + quotedPost.id), quotedPost }));
  const { api } = feedCaller([...hidden, ...quoted]);
  const first = await api.list({ limit: hidden.length - 1, sort: "recommended" });
  assert.deepEqual(first.items, []);
  assert.equal(first.nextCursor, "moderated");
  const second = await api.list({ cursor: first.nextCursor, sort: "recommended" });
  assert.equal(second.items.length, quoted.length);
  assert.deepEqual(second.items.flatMap((row) => row.quotedPost ? [row.quotedPost.id] : []), ["safe"]);
});

test("weekly deduplicates both bounded pools before applying the result limit", async () => {
  const { api, queries } = feedCaller([post("only"), post("word", "x", 0, "quiet"), post("a"), post("b")]);
  const result = await api.topWeek({ limit: 2 });
  assert.deepEqual(ids(result), ["b", "a"]);
  assert.deepEqual(queries.map((q) => q.take), [50, 50, 4]);
});

test("the badge, hashtag suggestions and trends ignore muted words and invisible audiences", async () => {
  const { api } = feedCaller([
    post("only", "x", 0, "#hidden"), post("word", "x", 0, "#hush quiet"), post("ok", "x", 0, "#hello"),
  ]);
  assert.deepEqual(await api.newSince({ since: now.toISOString() }), { count: 1 });
  assert.deepEqual((await api.autocomplete({ query: "#h" })).hashtags, ["hello"]);
  assert.deepEqual(await api.trendingHashtags({ limit: 5 }), [{ tag: "hello", count: 1 }]);
});
