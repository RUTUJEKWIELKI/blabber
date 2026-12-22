import assert from "node:assert/strict";
import { test } from "node:test";

import { visiblePostCards } from "../lib/post-cards";
import { postCursor, readPostCursor } from "../lib/post-cursor";
import {
  checkPostPolicy, filterPostsByVisibility, readablePostIds, readablePostPreviews,
} from "../lib/social";
import { extrasRouter } from "./extras";
import { postRouter } from "./post";
import { socialRouter } from "./social";

function post(id: string, authorId = "author") {
  return {
    id, authorId, parentId: null as string | null, quotedPostId: null as string | null,
    content: "Published #topic", author: { isPrivate: false, suspendedUntil: null as Date | null },
    scheduledAt: null as Date | null, moderation: null as { postId: string } | null,
    deletedAt: null as Date | null, createdAt: new Date(), quotedPost: null,
    bookmarks: [], likes: [], reposts: [], _count: { replies: 0, quotes: 0, likes: 0, reposts: 0 },
  };
}

function fixture(rows = [post("main")]) {
  const metadata = new Map(rows.map(({ id, authorId }) => [id, {
    postId: id, authorId, visibility: "public", spoiler: false, contentWarning: null as string | null, title: null as string | null,
    bestReplyId: null as string | null, friendsListId: null as string | null,
    threadId: null as string | null,
  }]));
  const state = {
    followed: false, blocked: false, blockedBy: false, hidden: false,
    muted: false, inactive: false, deleting: false, friend: false, close: false,
    listOwner: null as string | null,
  };
  const db = {
    user: { findUnique: async () => ({ mutedWords: ["filtered"], suspendedUntil: null }) },
    threadMute: { findMany: async () => [] },
    contentPreference: { findUnique: async () => ({ display: "blur", recommendations: "standard" }) },
    accountState: { findMany: async () => state.inactive ? [{ userId: "author" }] : [] },
    accountDeletion: { findMany: async () => state.deleting ? [{ userId: "author" }] : [] },
    mutedUser: { findMany: async () => state.muted ? [{ mutedId: "author" }] : [] },
    hiddenPost: { findMany: async () => state.hidden ? [{ postId: "main" }] : [] },
    blockedUser: {
      findMany: async ({ where }: { where: { blockedId?: string } }) =>
        where.blockedId
          ? state.blockedBy ? [{ blockerId: "author" }] : []
          : state.blocked ? [{ blockedId: "author" }] : [],
    },
    follow: { findMany: async () => state.followed ? [{ followingId: "author" }] : [] },
    friendship: { findMany: async () => state.friend
      ? [{ userAId: "author", userBId: "viewer", closeByA: state.close, closeByB: true }] : [] },
    friendListMember: { findMany: async () => state.listOwner
      ? [{ listId: "list", list: { ownerId: state.listOwner } }] : [] },
    post: {
      findMany: async ({ where, select }: { where: { id?: { in?: string[] } }; select?: { quotedPostId?: boolean } }) => {
        if (!where.id?.in && select?.quotedPostId) return rows.filter((row) => row.parentId || row.quotedPostId);
        return rows.filter(({ id }) => !where.id?.in || where.id.in.includes(id));
      },
      findUnique: async ({ where }: { where: { id: string } }) => rows.find(({ id }) => id === where.id),
    },
    postMetaSocial: {
      findMany: async ({ where }: { where: { postId: { in: string[] } } }) =>
        [...metadata.values()].filter((row) => where.postId.in.includes(row.postId)),
    },
  };
  const context = { db, session: { user: { username: "fixture_user", id: "viewer" } } } as never;
  return {
    db, metadata, state, rows, api: postRouter.createCaller(context),
    social: socialRouter.createCaller(context), extras: extrasRouter.createCaller(context),
  };
}

test("missing and mismatched audience records never publish, including to followers", async () => {
  const { db, metadata, state } = fixture();
  const read = (viewer = "viewer") => readablePostIds(db, viewer, ["main", "unknown"]);
  state.followed = true;
  metadata.get("main")!.authorId = "different";
  assert.deepEqual([...await read()], []);
  metadata.delete("main");
  assert.deepEqual([...await read()], []);
  assert.deepEqual([...await read("author")], ["main"]);
  assert.equal((await readablePostPreviews(db, "author", ["main"])).size, 0);
});

test("current private profile, both block directions, exclusions and account states override grants", async () => {
  const { db, state, rows } = fixture();
  const allowed = async () => (await readablePostIds(db, "viewer", ["main"])).has("main");
  const main = rows[0]!;
  main.author.isPrivate = true;
  assert.equal(await allowed(), false);
  state.followed = true;
  assert.equal(await allowed(), true);
  for (const flag of ["blocked", "blockedBy", "hidden", "muted", "inactive", "deleting"] as const) {
    state[flag] = true;
    assert.equal(await allowed(), false, flag);
    state[flag] = false;
  }
  main.author.suspendedUntil = new Date("2999-01-01");
  assert.equal(await allowed(), false);
  main.author.suspendedUntil = null;
  const stale = { ...main };
  main.content = "edited";
  assert.deepEqual(await filterPostsByVisibility(db, [stale], "viewer"), []);
  main.content = "FILTERED";
  assert.equal(await allowed(), false);
});

test("friendship, author-side close flag and list owner must match the current audience", async () => {
  const { db, metadata, state, rows } = fixture();
  const meta = metadata.get("main")!;
  const read = () => filterPostsByVisibility(db, rows, "viewer");
  meta.visibility = "friends";
  assert.deepEqual(await read(), []);
  state.friend = true;
  assert.equal((await read()).length, 1);
  meta.visibility = "closeFriends";
  assert.deepEqual(await read(), []);
  state.close = true;
  assert.equal((await read()).length, 1);
  meta.visibility = "list";
  meta.friendsListId = "list";
  state.listOwner = "unrelated";
  assert.deepEqual(await read(), []);
  state.listOwner = "author";
  const granted = await read();
  assert.equal(granted.length, 1);
  assert.equal(granted[0]!._social!.friendsListId, null);
  state.listOwner = null;
  assert.deepEqual(await read(), []);
});

test("reply and thread ancestry is mandatory; warning previews, removed parents and cycles fail closed", async () => {
  const main = post("main");
  const reply = { ...post("reply", "other"), parentId: "main" };
  const { db, metadata } = fixture([main, reply, post("part")]);
  metadata.get("part")!.threadId = "main";
  const read = () => readablePostIds(db, "viewer", ["reply", "part"]);
  assert.deepEqual([...await read()], ["reply", "part"]);
  metadata.get("main")!.spoiler = true;
  assert.equal((await readablePostPreviews(db, "viewer", ["reply", "part"])).size, 0);
  metadata.get("main")!.spoiler = false;
  main.deletedAt = new Date();
  assert.equal((await read()).size, 0);
  main.deletedAt = null;
  main.moderation = { postId: main.id };
  assert.equal((await read()).size, 0);
  main.moderation = null;
  main.scheduledAt = new Date("2999-01-01");
  assert.equal((await read()).size, 0);
  assert.equal((await readablePostIds(db, "author", [main.id])).size, 0);
  main.scheduledAt = new Date("2000-01-01");
  assert.equal((await read()).size, 0, "due but unclaimed ancestors remain private");
  assert.equal((await readablePostIds(db, "viewer", [main.id])).size, 0);
  const ownQueue = { scheduledOwnerIds: new Set([main.id]) };
  assert.equal((await readablePostIds(db, "author", [main.id], ownQueue)).size, 1);
  assert.equal((await readablePostIds(db, "viewer", [main.id], ownQueue)).size, 0);
  main.scheduledAt = null;
  main.parentId = "reply";
  assert.equal((await read()).size, 0);
  main.parentId = "missing";
  assert.equal((await read()).size, 0);
});

test("safe card redacts private quotes, pins and reply counts, and rechecks after audience changes", async () => {
  const parent = post("main");
  parent._count.replies = 2;
  const other = { ...post("child", "other"), parentId: parent.id };
  const extra = { ...post("private", "other"), parentId: parent.id };
  const { db, metadata } = fixture([parent, other, extra]);
  metadata.get("main")!.bestReplyId = extra.id;
  metadata.get("private")!.visibility = "onlyMe";
  const render = async () => (await visiblePostCards(db, [{ ...parent, quotedPost: extra }], "viewer"))[0]!;
  const first = await render();
  assert.equal(first._count.replies, 1);
  assert.equal(first._social?.bestReplyId, null);
  assert.equal(first.quotedPost, null);
  metadata.get("private")!.visibility = "public";
  const next = await render();
  assert.equal(next._count.replies, 2);
  assert.equal(next._social?.bestReplyId, extra.id);
  assert.equal(next.quotedPost?.id, extra.id);
});

test("private parent denies child across feeds, profile, search, history, metadata and interactions", async () => {
  const reply = { ...post("reply", "other"), parentId: "main" };
  const { api, db, metadata, social, extras } = fixture([post("main"), reply]);
  metadata.get("main")!.visibility = "onlyMe";
  for (const filters of [{}, { query: "Published" }, { repliesByAuthorId: "other" }]) {
    assert.deepEqual((await api.list(filters)).items, []);
  }
  const id = { id: "reply" };
  const postId = { postId: id.id };
  const operations = [
    () => api.byId(id), () => api.editHistory(id), () => api.likers(id),
    () => api.toggleLike(id), () => api.toggleRepost(id), () => api.toggleBookmark(id),
    () => api.votePoll({ ...postId, optionId: "option" }), () => api.hide(id),
    () => api.report({ ...id, reason: "Spam" }), () => social.editHistoryDiff(postId),
    () => social.postMeta(postId), () => extras.listCoAuthors(postId),
    () => extras.tagBookmark({ ...postId, tags: [] }),
  ];
  for (const operation of operations) {
    await assert.rejects(operation, { code: "NOT_FOUND" });
  }
  for (const kind of ["reply", "quote"] as const) {
    assert.equal(await checkPostPolicy(db, { ...postId, kind, authorId: "other", viewerId: "viewer" }),
      "That post does not exist");
  }
});

test("policy and content share one snapshot; stale attachment and cached relationship grants are rejected", async () => {
  const { db, rows, state } = fixture();
  const calls: string[] = [];
  const snapshot = {
    ...db,
    post: { findMany: async () => [{ ...rows[0]!, imageUrl: "current", linkTitle: "updated" }] },
  };
  const client = {
    async $transaction<T>(run: (tx: typeof snapshot) => Promise<T>, options: { isolationLevel: string }) {
      calls.push(options.isolationLevel);
      return run(snapshot);
    },
  };
  const current = { ...rows[0]!, imageUrl: "current", linkTitle: "updated" };
  assert.deepEqual(await filterPostsByVisibility(client, [{ ...current, imageUrl: "old" }], "viewer"), []);
  assert.deepEqual(await filterPostsByVisibility(client, [{ ...current, linkTitle: "old" }], "viewer"), []);
  assert.equal((await filterPostsByVisibility(client, [current], "viewer")).length, 1);
  state.blocked = true;
  const exclusions = { followingIds: ["author"], authorIds: [], hiddenPostIds: [], mutedWords: [] };
  assert.deepEqual(await filterPostsByVisibility(client, [current], "viewer", { exclusions }), []);
  assert.deepEqual(calls, Array(4).fill("RepeatableRead"));
});

test("filtered anchors are opaque, authenticated and viewer-bound; visible anchors remain compatible", async () => {
  const { db, state } = fixture();
  const id = "unavailable-post-id";
  const cursor = postCursor("reader", id, [])!;
  assert.ok(!cursor.includes(id));
  assert.equal(await readPostCursor(db, "reader", cursor), id);
  await assert.rejects(readPostCursor(db, "other", cursor), { code: "BAD_REQUEST" });
  await assert.rejects(readPostCursor(db, "reader", cursor + "a"), { code: "BAD_REQUEST" });
  assert.equal(postCursor("reader", "main", [{ id: "main" }]), "main");
  assert.equal(await readPostCursor(db, "reader", "main"), "main");
  state.blocked = true;
  for (const raw of ["main", "unknown"]) {
    await assert.rejects(readPostCursor(db, "reader", raw), { code: "BAD_REQUEST", message: "Invalid feed cursor" });
  }
});

test("only the author can read historical text even after publishing a previously private post", async () => {
  const { db: policy, metadata } = fixture();
  let requests = 0;
  const db = {
    ...policy,
    postEditHistory: { findMany: async () => {
      requests++;
      return [{ id: "version", content: "Earlier private version", createdAt: new Date() }];
    } },
  };
  const callers = (id: string) => {
    const ctx = { db, session: { user: { username: "fixture_user", id } } } as never;
    return { posts: postRouter.createCaller(ctx), social: socialRouter.createCaller(ctx) };
  };
  metadata.get("main")!.visibility = "onlyMe";
  const owner = callers("author");
  const reader = callers("reader");
  assert.equal((await owner.posts.editHistory({ id: "main" }))[0]?.content, "Earlier private version");
  metadata.get("main")!.visibility = "public";
  assert.equal((await reader.posts.list({})).items[0]?.content, "Published #topic");
  await assert.rejects(reader.posts.editHistory({ id: "main" }), { code: "NOT_FOUND" });
  await assert.rejects(reader.social.editHistoryDiff({ postId: "main" }), { code: "NOT_FOUND" });
  assert.equal(requests, 1, "do not query historical text for another user");
  const diff = await owner.social.editHistoryDiff({ postId: "main" });
  assert.equal(diff.items[0]?.before, "Earlier private version");
  assert.equal(diff.items[0]?.after, "Published #topic");
});

test("overdue schedules stay in the owner's paginated queue until publication, even during a worker outage", async () => {
  const pending = [
    { ...post("overdue"), scheduledAt: new Date("2000-01-01") as Date | null },
    { ...post("future"), scheduledAt: new Date("2099-01-01") as Date | null },
  ];
  const { db: policy } = fixture(pending);
  const db = {
    ...policy,
    post: {
      ...policy.post,
      findMany: async (args: any) => {
        if (args.where.id?.in) return policy.post.findMany(args);
        const { scheduledAt, AND } = args.where;
        if (scheduledAt === null) return pending.filter(row => row.scheduledAt === null);
        assert.deepEqual(scheduledAt, { not: null });
        assert.ok(AND.some((clause: { authorId?: string }) => clause.authorId === "author"));
        const start = args.cursor ? pending.findIndex(row => row.id === args.cursor.id) + args.skip : 0;
        return pending.slice(start).filter(row => row.scheduledAt !== null).slice(0, args.take);
      },
      deleteMany: async ({ where }: any) => {
        assert.deepEqual(where, {
          id: "overdue", authorId: "author", scheduledAt: { not: null },
          deletedAt: null, moderation: { is: null },
        });
        return { count: pending[0]!.scheduledAt === null ? 0 : 1 };
      },
    },
  };
  const api = (id: string) => postRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  const owner = api("author");
  const reader = api("reader");
  assert.deepEqual((await owner.list({})).items, []);
  assert.deepEqual((await reader.list({})).items, []);
  const first = await owner.list({ scheduledOnly: true, limit: 1 });
  assert.equal(first.items[0]?.id, "overdue");
  assert.equal(first.nextCursor, "overdue");
  const next = await owner.list({ scheduledOnly: true, limit: 1, cursor: first.nextCursor });
  assert.equal(next.items[0]?.id, "future");
  await assert.rejects(owner.list({ cursor: first.nextCursor }), { code: "BAD_REQUEST" });
  await assert.rejects(reader.list({ scheduledOnly: true, cursor: first.nextCursor }), { code: "BAD_REQUEST" });
  assert.equal((await readablePostPreviews(db, "author", ["overdue"])).size, 0);
  pending[0]!.scheduledAt = null;
  assert.equal((await reader.list({})).items[0]?.id, "overdue");
  assert.deepEqual((await owner.list({ scheduledOnly: true })).items.map(row => row.id), ["future"]);
  await assert.rejects(owner.cancelScheduled({ id: "overdue" }), { code: "NOT_FOUND" });
});

test("linked replies disclose only the authorized parent and selected card, counting one view", async () => {
  const parent = post("root");
  const reply = { ...post("direct", "responder"), parentId: parent.id };
  const secret = post("unavailable-quote", "someone");
  const { db: policy, metadata, state } = fixture([parent, reply, secret]);
  metadata.get(parent.id)!.bestReplyId = reply.id;
  metadata.get(secret.id)!.visibility = "onlyMe";
  const views: string[] = [];
  let stale = false;
  const db = {
    ...policy,
    post: {
      ...policy.post,
      findUnique: async ({ where, include }: any) => {
        assert.equal(where.id, reply.id);
        assert.ok(include.parent.include.author);
        return {
          ...reply,
          parent: { ...parent, content: stale ? "Superseded" : parent.content, quotedPost: secret },
        };
      },
      findMany: async (args: any) => {
        assert.equal(args.where.parentId, undefined, "must not scan siblings to find a direct reply");
        return policy.post.findMany(args);
      },
      update: async ({ where }: any) => {
        views.push(where.id);
        return { viewCount: views.length };
      },
    },
  };
  const api = postRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never);
  const open = () => api.byId({ id: reply.id });
  const result = await open();
  assert.equal(result.parent?.id, parent.id);
  assert.equal(result.parent?.quotedPost, null);
  assert.equal(result.post.id, reply.id);
  assert.equal(result.post.parentAuthorId, parent.authorId);
  assert.equal(result.post.isBestReply, true);
  assert.deepEqual(result.replies, []);
  stale = true;
  await assert.rejects(open(), { code: "NOT_FOUND" });
  stale = false;
  metadata.get(reply.id)!.visibility = "onlyMe";
  await assert.rejects(open(), { code: "NOT_FOUND" });
  metadata.get(reply.id)!.visibility = "public";
  state.blockedBy = true;
  await assert.rejects(open(), { code: "NOT_FOUND" });
  state.blockedBy = false;
  metadata.get(parent.id)!.visibility = "onlyMe";
  await assert.rejects(open(), { code: "NOT_FOUND" });
  metadata.get(parent.id)!.visibility = "public";
  parent.deletedAt = new Date();
  await assert.rejects(open(), { code: "NOT_FOUND" });
  assert.deepEqual(views, [reply.id]);
});

test("replaying an explicit undo cannot repost; callers without intent can still toggle", async () => {
  const { db: policy, state } = fixture();
  let active = true;
  let creates = 0;
  let notifications = 0;
  const db = {
    ...policy,
    repost: {
      findUnique: async () => active ? { id: "record" } : null,
      deleteMany: async ({ where }: any) => {
        assert.deepEqual(where, { userId: "viewer", postId: "main" });
        active = false;
      },
      create: async () => { creates++; active = true; },
      count: async () => Number(active),
    },
    notification: { createMany: async () => { notifications++; } },
  };
  const api = postRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "viewer" } } } as never);
  const intent = (reposted?: boolean) => api.toggleRepost({ id: "main", reposted });
  assert.deepEqual(await intent(false), { reposted: false, repostCount: 0 });
  assert.deepEqual(await intent(false), { reposted: false, repostCount: 0 });
  assert.equal(creates, 0);
  assert.deepEqual(await intent(true), { reposted: true, repostCount: 1 });
  assert.deepEqual(await intent(true), { reposted: true, repostCount: 1 });
  assert.equal(creates, 1);
  assert.equal(notifications, 1);
  assert.deepEqual(await intent(), { reposted: false, repostCount: 0 });
  state.blocked = true;
  await assert.rejects(intent(true), { code: "NOT_FOUND" });
  assert.equal(creates, 1);
});

test("feed and trending tags do not require the offline language column", async () => {
  const { db, api, metadata } = fixture([post("visible"), post("private")]);
  metadata.get("private")!.visibility = "onlyMe";
  const findMany = db.postMetaSocial.findMany;
  db.postMetaSocial.findMany = async (args: Parameters<typeof findMany>[0] & { select?: Record<string, boolean> }) => {
    // An implicit select fetches every scalar, including columns not yet migrated.
    assert.ok(args.select?.visibility);
    assert.ok(!args.select.language);
    return findMany(args);
  };
  assert.deepEqual((await api.list({})).items.map(item => item.id), ["visible"]);
  assert.deepEqual(await api.trendingHashtags({}), [{ tag: "topic", count: 1 }]);
  assert.deepEqual((await api.topWeek({})).map(item => item.id), ["visible"]);
});

test("a declared adult label withholds the full post, descendant and quoted preview even from its owner", async () => {
  const root = { ...post("root"), imageUrl: "https://example.test/fixture.png" };
  const reply = { ...post("reply", "friend"), parentId: root.id };
  const f = fixture([root, reply, post("outside")]);
  f.metadata.get("root")!.contentWarning = "18+";
  for (const viewer of ["viewer", "author"]) {
    assert.equal((await readablePostIds(f.db, viewer, [root.id, reply.id])).size, 0);
    assert.equal((await readablePostPreviews(f.db, viewer, [root.id, reply.id])).size, 0);
    const result = await visiblePostCards(f.db, [{ ...post("outside"), quotedPost: root }], viewer);
    assert.equal(result[0]?.quotedPost, null);
    assert.ok(!JSON.stringify(result).includes(root.imageUrl));
  }
  f.metadata.get("root")!.contentWarning = "Discussion of grief";
  assert.deepEqual([...(await readablePostIds(f.db, "viewer", [root.id, reply.id]))], ["root", "reply"]);
  f.metadata.get("root")!.title = "[NSFW] Sample";
  assert.equal((await readablePostIds(f.db, "viewer", [root.id, reply.id])).size, 0);
});

test("Wrapped verifies just its top preview and withholds warnings, restricted titles and stale media", async () => {
  const best = { ...post("best", "viewer"), imageUrl: "https://example.test/fixture.png" };
  best._count.likes = 5;
  const runnerUp = post("runner-up", "viewer");
  const f = fixture([best, runnerUp]);
  const checked: string[][] = [];
  let previewWasEdited = false;
  const count = async () => 0;
  const db = {
    ...f.db, like: { findMany: async () => [], count }, bookmark: { count }, repost: { count },
    follow: { ...f.db.follow, count },
    post: {
      ...f.db.post,
      findMany: async (args: Parameters<typeof f.db.post.findMany>[0]) => {
        if (args.where.id?.in) checked.push(args.where.id.in);
        const rows = await f.db.post.findMany(args);
        return args.where.id?.in && previewWasEdited
          ? rows.map((row) => ({ ...row, imageUrl: "https://example.test/replacement.png" }))
          : rows;
      },
    },
  };
  const api = extrasRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "viewer" } } } as never);
  const wrapped = async () => (await api.wrapped({})).mostLikedPost;
  assert.equal((await wrapped())?.imageUrl, best.imageUrl);
  const meta = f.metadata.get(best.id)!;
  meta.title = "[18+] Example";
  assert.equal(await wrapped(), null);
  meta.title = null;
  meta.contentWarning = "Photosensitivity";
  assert.equal(await wrapped(), null);
  meta.contentWarning = null;
  previewWasEdited = true;
  assert.equal(await wrapped(), null);
  assert.deepEqual(checked, [["best"], ["best"], ["best"], ["best"]]);
});

test("opening a public reply reads only relations relevant to its cards, inside the policy snapshot", async () => {
  const parent = post("root", "writer");
  const reply = { ...post("leaf", "other"), parentId: parent.id };
  const { db: policy } = fixture([parent, reply]);
  const scopes: Record<string, string[][]> = { mute: [], blocked: [], blockedBy: [], hidden: [] };
  const irrelevant = async () => assert.fail("public cards need no friend, list or follow lookups");
  const tx = {
    ...policy,
    friendship: { findMany: irrelevant }, friendListMember: { findMany: irrelevant }, follow: { findMany: irrelevant },
    mutedUser: { findMany: async ({ where }: any) => { scopes.mute!.push(where.AND.mutedId.in); return []; } },
    blockedUser: { findMany: async ({ where }: any) => {
      if (where.blockerId === "viewer") scopes.blocked!.push(where.AND.blockedId.in);
      else {
        assert.equal(where.blockedId, "viewer");
        scopes.blockedBy!.push(where.AND.blockerId.in);
      }
      return [];
    } },
    hiddenPost: { findMany: async ({ where }: any) => { scopes.hidden!.push(where.postId.in); return []; } },
  };
  const db = {
    // No unbounded graph reads are needed outside the permission snapshot.
    post: {
      findUnique: async () => ({ ...reply, parent }),
      update: async () => ({ viewCount: 1 }),
    },
    $transaction: async (run: (snapshot: typeof tx) => unknown, options: { isolationLevel?: string }) => {
      assert.equal(options.isolationLevel, "RepeatableRead");
      return run(tx);
    },
  };
  const api = postRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "viewer" } } } as never);
  const result = await api.byId({ id: reply.id });
  assert.equal(result.post.id, reply.id);
  assert.equal(result.parent?.id, parent.id);
  for (const key of ["mute", "blocked", "blockedBy"] as const) {
    assert.deepEqual(scopes[key], [["writer", "other"]], key);
  }
  assert.deepEqual(scopes.hidden, [["root", "leaf"]]);
});

test("restricted parent and pinned dependencies scope friendship, follow and list checks independently", async () => {
  const root = post("root", "writer");
  root.author.isPrivate = true;
  const leaf = { ...post("leaf", "helper"), parentId: root.id };
  const pinned = { ...post("pinned", "guest"), parentId: leaf.id };
  const { db: policy, metadata } = fixture([root, leaf, pinned]);
  metadata.get(root.id)!.visibility = "closeFriends";
  metadata.get(leaf.id)!.bestReplyId = pinned.id;
  metadata.get(pinned.id)!.visibility = "list";
  metadata.get(pinned.id)!.friendsListId = "guests";
  let isClose = true, listOwner = "guest";
  const db = {
    ...policy,
    follow: { findMany: async ({ where }: any) => {
      assert.deepEqual(where, { followerId: "viewer", followingId: { in: ["writer"] } });
      return [{ followingId: "writer" }];
    } },
    friendship: { findMany: async ({ where }: any) => {
      const match = { in: ["writer"] };
      assert.deepEqual(where, { status: "accepted", OR: [
        { userAId: "viewer", userBId: match }, { userBId: "viewer", userAId: match },
      ] });
      return [{ userAId: "writer", userBId: "viewer", closeByA: isClose, closeByB: false }];
    } },
    friendListMember: { findMany: async ({ where }: any) => {
      assert.deepEqual(where, { userId: "viewer", listId: { in: ["guests"] } });
      return [{ listId: "guests", list: { ownerId: listOwner } }];
    } },
  };
  const read = () => filterPostsByVisibility(db, [leaf], "viewer");
  assert.equal((await read())[0]?._social?.bestReplyId, "pinned");
  listOwner = "wrong";
  assert.equal((await read())[0]?._social?.bestReplyId, null);
  isClose = false;
  assert.deepEqual(await read(), []);
});
