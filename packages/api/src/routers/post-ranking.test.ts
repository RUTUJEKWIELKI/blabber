import assert from "node:assert/strict";
import { test } from "node:test";

import { prepareRecommendations, rankFeed, rankTrendingTags } from "../lib/feed-ranking";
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
  where: { AND?: unknown[]; deletedAt?: unknown; id?: { in?: string[] } };
  select?: { authorId?: boolean };
};

type InterestQuery = { where: { userId: string; slug: { in: string[] } }; select: { slug: true } };

function feedCaller(rows: readonly { id: string; authorId: string; quotedPost?: { id: string; authorId: string } | null }[], selected: string[] = [], extraError?: unknown,
  preference: { display: string; recommendations: string } | null = null) {
  const interestReads: InterestQuery[] = [];
  function interests(error?: unknown) {
    return { findMany: async (query: InterestQuery) => {
      interestReads.push(query);
      if (error) throw error;
      return selected.filter((slug) => query.where.slug.in.includes(slug)).map((slug) => ({ slug }));
    } };
  }
  const queries: Query[] = [];
  const policyRows = [...rows, ...rows.flatMap((row) => row.quotedPost ? [row.quotedPost] : [])];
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
    userInterest: interests(), userInterestExt: interests(extraError),
    friendship: empty, friendListMember: empty, postModeration: empty,
    accountState: empty, accountDeletion: empty,
    contentPreference: { findUnique: async () => preference },
    postMetaSocial: { findMany: async () => policyRows.map(({ id, authorId }) => ({
      postId: id, authorId, visibility: id === "only" ? "onlyMe" : "public",
      spoiler: id === "spoiler", contentWarning: id === "warning" ? "Sensitive" : null,
    })) },
    post: {
      findMany: async (query: Query) => {
        if (query.select?.authorId && query.where.id?.in) {
          return policyRows.filter(({ id }) => query.where.id?.in?.includes(id));
        }
        queries.push(query);
        const start = query.cursor ? rows.findIndex((row) => row.id === query.cursor?.id) + 1 : 0;
        return rows.slice(start, start + (query.take ?? rows.length));
      },
    },
  };
  return {
    queries, interestReads,
    api: postRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never),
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
  assert.ok(first.nextCursor && !first.nextCursor.includes("moderated"), "do not reveal a hidden cursor ID");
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

test("catalog interests work from the first page with no follow graph; explicit tags are stronger", () => {
  const posts = [
    post("a", "a", 0, "#gaming"),
    post("b", "b", 0, "I love GAMING!"),
    post("c", "c", 0, "#gaming_news gaming2"),
    post("d", "d", 0, "art"),
    post("e", "e", 0, "#music"),
  ];
  const cold = {
    ...recommended, followingIds: new Set<string>(), followedTags: new Set<string>(),
    interests: new Set(["gaming", "art"]),
  };
  assert.deepEqual(ids(rankFeed(posts, cold)), ["a", "b", "e", "d", "c"]);
  assert.deepEqual(ids(rankFeed(posts, { ...cold, followedTags: new Set(["music"]) })), ["e", "a", "b", "d", "c"]);
  assert.deepEqual(ids(rankFeed(posts, { ...cold, interests: new Set() })), ["e", "d", "c", "b", "a"]);
  assert.deepEqual(ids(rankFeed([
    post("a", "a", 1, "#gaming #music #art gaming"), post("b", "b", 0, "#music"),
  ], { ...recommended, interests: cold.interests })), ["b", "a"], "do not stack affinities");
});

test("no interest or followed-tag signal from warnings, spoilers, URL targets or usernames", () => {
  const { tags, interests } = prepareRecommendations([
    post("1", "x", 0, "||#art gaming||"),
    post("2", "y", 0, "https://example.com/gaming#art @coding [label](https://example.com/esports)"),
    { ...post("3", "z", 0, "#coding"), _social: { spoiler: true } },
    { ...post("4", "w", 0, "#music"), _social: { contentWarning: "Sensitive" } },
    post("5", "v", 0, "**Chess**! #BOOKS"),
  ]);
  assert.deepEqual(tags, ["books"]);
  assert.deepEqual(interests, ["books", "chess"]);
});

test("a third same-topic post yields to another topic without dropping results or changing weekly", () => {
  const rows = [
    post("d", "d", 0, "#gaming"), post("c", "c", 0, "#gaming"), post("b", "b", 0, "#gaming"), post("a"),
  ];
  const picks = { ...recommended, interests: new Set(["gaming"]) };
  assert.deepEqual(ids(rankFeed(rows, picks)), ["d", "c", "a", "b"]);
  assert.deepEqual(ids(rankFeed([...rows].reverse(), picks)), ["d", "c", "a", "b"]);
  assert.deepEqual(ids(rankFeed(rows, { mode: "weekly", now })), ["d", "c", "b", "a"]);
  assert.deepEqual(ids(rankFeed(rows.slice(0, 3), picks)), ["d", "c", "b"]);
});

test("repeat text is downranked across authors without suppressing short social replies", () => {
  const first = post("c", "one", 0, "Join our weekly chess club stream!");
  const duplicate = post("b", "two", 0, "  join OUR  weekly chess club stream! ");
  const other = post("a", "three", 2);
  assert.deepEqual(ids(rankFeed([duplicate, first, other], recommended)), ["c", "a", "b"]);
  assert.deepEqual(ids(rankFeed([post("c", "one", 0, "Hi!"), post("b", "two", 0, "Hi!"), other], recommended)), ["c", "b", "a"]);
});

test("only visible page interests are read for the viewer; no optional reads on other sorts", async () => {
  const rows = [
    post("only", "x", 0, "#science"), post("hidden", "y", 0, "#travel"),
    post("z"), post("b", "b", 0, "Gaming!"), post("a", "a", 0, "#esports"), post("next", "n", 0, "#design"),
  ];
  const { api, interestReads } = feedCaller(rows, ["gaming", "esports"]);
  const page = await api.list({ limit: 4, sort: "recommended" });
  assert.deepEqual(ids(page.items), ["a", "b", "z"]);
  assert.equal(page.nextCursor, "a");
  assert.deepEqual(interestReads, ["gaming", "esports"].map((slug) => ({
    where: { userId: "reader", slug: { in: [slug] } }, select: { slug: true },
  })));
  await api.list({ sort: "latest" });
  await api.list({ sort: "top" });
  await api.list({ sort: "recommended", following: true });
  await api.list({ sort: "recommended", authorId: "a" });
  await api.list({ sort: "recommended", query: "gaming" });
  assert.equal(interestReads.length, 2);
  assert.equal("signals" in page.items[0]!, false);
});

test("no matching terms skip reads; optional catalog absence degrades but other errors propagate", async () => {
  const plain = feedCaller([post("z"), post("a", "a", 0, "New here!")]);
  await plain.api.list({ sort: "recommended" });
  assert.deepEqual(plain.interestReads, []);
  const rows = [post("z"), post("b", "b", 0, "#esports"), post("a", "a", 0, "#gaming")];
  const partial = feedCaller(rows, ["gaming", "esports"], { code: "P2021" });
  assert.deepEqual(ids((await partial.api.list({ sort: "recommended" })).items), ["a", "z", "b"]);
  const broken = feedCaller(rows, [], Error("db unavailable"));
  await assert.rejects(() => broken.api.list({ sort: "recommended" }), /db unavailable/);
});
test("creator aliases are exact hashtag hints, not subscriptions or extra topic slots", async () => {
  const unrelated = post("z", "z", 0, "gamedev playtest #robloxdevs #indiegames");
  const dev = post("d", "d", 0, "#RobloxDev");
  const play = post("c", "c", 0, "#playtesting");
  const game = post("b", "b", 0, "#indiegame");
  const rows = [unrelated, dev, play, game];
  const gaming = feedCaller(rows, ["gaming"]);
  assert.deepEqual(ids((await gaming.api.list({ sort: "recommended" })).items), ["d", "c", "z", "b"]);
  assert.deepEqual(ids((await gaming.api.list({ following: true })).items), []);
  const coding = feedCaller(rows, ["coding"]);
  assert.deepEqual(ids((await coding.api.list({ sort: "recommended" })).items), ["d", "z", "c", "b"]);
  assert.deepEqual(prepareRecommendations([unrelated]).interests, []);
  assert.deepEqual(prepareRecommendations([post("a", "a", 0, "#gamedev #roblox #playtest")]).interests, ["gaming", "coding"]);
});

test("search constrains date, exact author and image in SQL, still applies audience checks and folded topics", async () => {
  const rows = ["ok", "only", "blocked", "muted", "hidden"].map(id =>
    post(id, ["muted", "blocked"].includes(id) ? id : "writer", 0, "#Łódź #art"));
  const { api, queries } = feedCaller([...rows, post("different", "writer", 0, "#Łódź #article")]);
  const from = "2026-12-15T00:00:00.000Z";
  const to = "2026-12-15T23:59:59.999Z";
  const result = await api.list({ from, to, author: "WRITER", query: "#art", hashtag: "lodz", mediaFilter: "image" });
  assert.deepEqual(ids(result.items), ["ok"]);
  const where = queries[0]?.where as Record<string, unknown>;
  assert.deepEqual(where.createdAt, { gte: new Date(from), lte: new Date(to) });
  assert.deepEqual(where.imageUrl, { not: null });
  assert.equal("parentId" in where, false, "filtered searches include replies");
  assert.deepEqual(queries[0]?.where.AND?.at(-1), { author: { username: "writer" } });
  assert.deepEqual(queries[0]?.where.AND?.[1], { authorId: { notIn: ["muted", "blocked", "blocker"] } });
  await assert.rejects(api.list({ from: to, to: from }), { code: "BAD_REQUEST" });
  await assert.rejects(api.list({ author: "bad name" }), { code: "BAD_REQUEST" });
});

test("warning preferences may narrow discovery but cannot unlock adult-labeled posts", async () => {
  const posts = [post("warning"), post("declared", "creator", 0, "[NSFW] sample"), post("ordinary")];
  const api = (display: string, recommendations: string) => feedCaller(posts, [], undefined, { display, recommendations }).api;
  for (const [display, recommendations, expected] of [
    ["blur", "less", ["ordinary"]], ["blur", "standard", ["ordinary", "warning"]],
    ["hide", "standard", ["ordinary"]], ["show", "standard", ["ordinary"]],
  ] as const) {
    const list = await api(display, recommendations).list({ sort: "recommended" });
    assert.deepEqual(ids(list.items).sort(), [...expected].sort());
  }
  assert.deepEqual(ids((await api("blur", "less").list({ sort: "latest" })).items), ["warning", "ordinary"]);
  assert.deepEqual(ids((await api("hide", "standard").list({ sort: "latest" })).items), ["ordinary"]);
});
