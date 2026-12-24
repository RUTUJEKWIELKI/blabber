import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { readCandidateRows, readForYouOffline } from "./for-you-postgres";

test("offline For You reads bounded PostgreSQL sources and scores only current eligible candidates", {
  skip: process.env.RUN_FOR_YOU_PG !== "1",
}, async (t) => {
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const prefix = randomUUID();
  const id = (name: string) => prefix + "-" + name;
  const asOf = new Date();
  const offset = (ms: number) => new Date(asOf.getTime() - ms);
  const recentNames = ["viewer", ...Array.from({ length: 31 }, (_, i) => "recent-" + i)];
  const otherNames = ["unfollowed", "muted", "blocked", "deactivated", "private", ...Array.from({ length: 7 }, (_, i) => "graph-" + i)];
  const users = [...recentNames, ...otherNames];
  t.after(async () => {
    try {
      await db.$transaction([
        db.postMetaSocial.deleteMany({ where: { authorId: { in: users.map(id) } } }),
        db.accountState.deleteMany({ where: { userId: { in: users.map(id) } } }),
        db.userInterestExt.deleteMany({ where: { userId: id("viewer") } }),
        db.user.deleteMany({ where: { id: { in: users.map(id) } } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  });
  await db.user.createMany({
    data: users.map((name) => ({
      id: id(name), name, email: id(name) + "@example.test",
      isPrivate: name === "private",
      createdAt: offset(recentNames.includes(name) ? 86_400_000 : 60 * 86_400_000),
    })),
  });
  await db.follow.createMany({
    data: [...Array.from({ length: 7 }, (_, i) => "graph-" + i), "private"].map((name) => ({
      followerId: id("viewer"), followingId: id(name),
    })),
  });
  await db.followedHashtag.create({ data: { userId: id("viewer"), tag: "art" } });
  await db.userInterestExt.create({ data: { userId: id("viewer"), slug: "gaming" } });
  await db.mutedUser.create({ data: { muterId: id("viewer"), mutedId: id("muted") } });
  await db.blockedUser.create({ data: { blockerId: id("blocked"), blockedId: id("viewer") } });
  await db.accountState.create({ data: { userId: id("deactivated"), deactivatedAt: offset(1_000) } });

  const named = [
    { name: "exact-tag", author: "unfollowed", content: "Topic #art" },
    { name: "partial-tag", author: "unfollowed", content: "Topic #article" },
    { name: "url-tag", author: "unfollowed", content: "Example https://example.test/#art" },
    { name: "match-alias", author: "unfollowed", content: "Topic #robloxdev" },
    { name: "word-fragment", author: "unfollowed", content: "Not gaming_favourites" },
    { name: "unknown", author: "unfollowed", content: "Hidden #art" },
    { name: "restricted", author: "unfollowed", content: "Hidden #art" },
    { name: "muted", author: "muted", content: "Hidden #art" },
    { name: "blocked", author: "blocked", content: "Hidden #art" },
    { name: "deactivated", author: "deactivated", content: "Hidden #art" },
    { name: "scheduled", author: "unfollowed", content: "Hidden #art" },
    { name: "private-profile", author: "private", content: "Legitimate follow #art #robloxdev" },
    { name: "thread-root", author: "unfollowed", content: "Hidden #art" },
    { name: "thread-part", author: "unfollowed", content: "Hidden #art" },
  ];
  const sources = [
    ...Array.from({ length: 77 }, (_, i) => ({ name: "graph-" + i, author: "graph-" + (i % 7), content: "Graph post" })),
    ...Array.from({ length: 63 }, (_, i) => ({ name: "interest-" + i, author: "unfollowed", content: "Topic #gaming" })),
    ...Array.from({ length: 31 }, (_, i) => ({ name: "creator-" + i, author: "recent-" + i, content: "Recent creator post" })),
  ];
  await db.post.createMany({
    data: [...named, ...sources].map(({ name, author, content }, i) => ({
      id: id(name), authorId: id(author), content, createdAt: offset((i + 1) * 1_000),
      ...(name === "scheduled" ? { scheduledAt: offset(15_000) } : {}),
    })),
  });
  await db.postMetaSocial.createMany({
    data: [...named, ...sources].filter(({ name }) => name !== "unknown").map(({ name, author }) => ({
      postId: id(name), authorId: id(author),
      visibility: ["restricted", "thread-root"].includes(name) ? "onlyMe" : "public",
      ...(name === "thread-part" ? { threadId: id("thread-root"), threadPosition: 2 } : {}),
    })),
  });

  const rawSources = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '350ms'`;
    return readCandidateRows(tx, {
      viewerId: id("viewer"), asOfMs: asOf.getTime(), followedTags: new Set(["art"]), interests: new Set(["gaming"]),
    });
  });
  assert.equal(rawSources.length, 160);
  for (const [source, total] of [["graph", 60], ["interests", 50], ["fresh", 30], ["underexposed", 20]] as const) {
    assert.equal(rawSources.filter((row) => row.source === source).length, total);
  }
  const get = () => readForYouOffline(db, id("viewer"), asOf);
  const result = await get();
  assert.equal(new Set(result.map((row) => row.id)).size, result.length);
  assert.ok(result.find((row) => row.id === id("exact-tag"))?.sources.includes("graph"));
  assert.ok(result.find((row) => row.id === id("match-alias"))?.sources.includes("interests"));
  for (const name of ["partial-tag", "url-tag"]) {
    assert.ok(!result.find((row) => row.id === id(name))?.sources.includes("graph"));
  }
  assert.ok(!result.find((row) => row.id === id("word-fragment"))?.sources.includes("interests"));
  for (const name of ["unknown", "restricted", "muted", "blocked", "deactivated", "scheduled", "thread-root", "thread-part"]) {
    assert.ok(!result.some((row) => row.id === id(name)), name + " is not eligible");
  }
  const privateProfile = result.find((row) => row.id === id("private-profile"));
  assert.deepEqual(privateProfile?.sources, ["graph"]);
  assert.ok((privateProfile?.score ?? 1) <= 0.45, "private text does not feed topic affinity");
  assert.ok(result.some((row) => row.explorationSlot && row.id.startsWith(id("creator-"))));
  assert.deepEqual(await get(), result);
  await db.postMetaSocial.update({ where: { postId: id("exact-tag") }, data: { visibility: "onlyMe" } });
  assert.ok(!(await get()).some((row) => row.id === id("exact-tag")), "fresh snapshot enforces narrowed audience");

  // Verify the fixture can use index paths. Existing databases can choose
  // the schedule index plus filtering/sorting on this small fixture. This
  // check says nothing about throughput or production planner choices.
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`ANALYZE "post"`;
    await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
    const graph = await tx.$queryRaw`
      EXPLAIN (FORMAT JSON)
      SELECT p."id" FROM "post" p
       WHERE p."authorId" = ${id("graph-0")} AND p."createdAt" >= ${offset(86_400_000)}
       ORDER BY p."createdAt" DESC, p."id" DESC LIMIT 12
    `;
    const recent = await tx.$queryRaw`
      EXPLAIN (FORMAT JSON)
      SELECT p."id" FROM "post" p
       WHERE p."parentId" IS NULL AND p."scheduledAt" IS NULL AND p."createdAt" >= ${offset(86_400_000)}
       ORDER BY p."createdAt" DESC, p."id" DESC LIMIT 640
    `;
    assert.match(JSON.stringify(graph), /post_authorId_createdAt_idx/);
    assert.match(JSON.stringify(recent), /post_(?:scheduledAt|parentId(?:_scheduledAt)?_createdAt|createdAt)_idx/);
  });
});

test("Home post.list: optional creator discovery, public audience thresholds, saved preferences and cursor isolation", {
  skip: process.env.RUN_FOR_YOU_PG !== "1",
}, async (t) => {
  const { postRouter } = await import("../routers/post");
  const { publicSmallCreators } = await import("./for-you-discovery");
  const { feedPreferencesRouter } = await import("../routers/feed-preferences");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.username, "blabber");
  assert.equal(url.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: url.toString() });
  const old = process.env.FOR_YOU_PREFERENCES_ENABLED;
  process.env.FOR_YOU_PREFERENCES_ENABLED = "true";
  const prefix = randomUUID();
  const id = (v: string) => prefix + "-" + v;
  const regular = Array.from({length: 10}, (_, i) => "regular-" + i);
  const audience = Array.from({length: 51}, (_, i) => "audience-" + i);
  const named = ["viewer", ...regular, ...audience, "small", "popular", "hidden-count", "new", "muter", "blocker", "blocked", "deleting", "private", "paused", "suspended"];
  t.after(async () => {
    if (old === undefined) delete process.env.FOR_YOU_PREFERENCES_ENABLED;
    else process.env.FOR_YOU_PREFERENCES_ENABLED = old;
    try {
      await db.$transaction([
        db.postMetaSocial.deleteMany({ where: { authorId: { in: named.map(id) } } }),
        db.accountState.deleteMany({ where: { userId: { in: named.map(id) } } }),
        db.accountDeletion.deleteMany({ where: { userId: { in: named.map(id) } } }),
        db.user.deleteMany({ where: { id: { in: named.map(id) } } }),
      ]);
    } finally { await db.$disconnect(); }
  });
  const now = new Date();
  const viewer = id("viewer");
  await db.user.createMany({ data: named.map(name => ({
    id: id(name), name, username: id(name), email: id(name) + "@example.test", isPrivate: name === "private",
    createdAt: new Date(+now - (name === "new" ? 0 : 3 * 86_400_000)),
    suspendedUntil: name === "suspended" ? new Date(+now + 86_400_000) : null,
  })) });
  await db.follow.createMany({ data: [
    ...regular.map(name => ({ followerId: viewer, followingId: id(name) })),
    ...audience.map(name => ({ followerId: id(name), followingId: id("popular") })),
    ...audience.slice(0, 50).map(name => ({ followerId: id(name), followingId: id("small") })),
  ] });
  await db.accountState.createMany({ data: [
    { userId: id("hidden-count"), fieldVisibility: { followers: "onlyMe" } },
    { userId: id("paused"), deactivatedAt: now },
  ] });
  await db.accountDeletion.create({ data: { userId: id("deleting"), deleteAfter: new Date(+now + 86_400_000) } });
  await db.blockedUser.createMany({ data: [
    { blockerId: id("blocker"), blockedId: viewer }, { blockerId: viewer, blockedId: id("blocked") },
  ] });
  await db.mutedUser.create({ data: { muterId: viewer, mutedId: id("muter") } });
  assert.deepEqual([...await publicSmallCreators(db, named.slice(named.indexOf("small")).map(id), now, viewer)], [id("small")]);
  await db.followedHashtag.create({ data: { userId: viewer, tag: "art" } });
  const authors = [...regular, "small", "popular", "hidden-count"];
  await db.post.createMany({ data: authors.map((name, i) => ({
    id: id("post-" + name), authorId: id(name), content: "Original figure study number " + i + " #art",
    createdAt: new Date(+now - (i + 1) * 1_000),
  })) });
  await db.postMetaSocial.createMany({ data: authors.map(name => ({
    postId: id("post-" + name), authorId: id(name), visibility: "public",
    language: name === "hidden-count" ? "fr" : name === "small" ? "pl" : null,
  })) });
  const context = { db, session: { user: { username: "fixture_reader", id: viewer } } } as never;
  const feed = postRouter.createCaller(context);
  const choices = feedPreferencesRouter.createCaller(context);
  const input = { limit: 12, sort: "discovery" as const };
  const page = await feed.list(input);
  const baseline = await feed.list({ ...input, sort: "recommended" });
  assert.equal(page.items[4]?.id, id("post-small"));
  assert.ok(baseline.items.findIndex(p => p.id === id("post-small")) >= 5);
  assert.deepEqual(page.items.slice(0, 4), baseline.items.slice(0, 4));
  assert.equal(page.nextCursor, baseline.nextCursor);
  assert.ok(page.nextCursor);
  const next = await feed.list({ ...input, cursor: page.nextCursor });
  assert.ok(next.items.every(p => !page.items.some(q => q.id === p.id)));
  assert.equal(next.items[0]?.id, id("post-hidden-count"));
  assert.deepEqual((await feed.list({ sort: "latest", following: true })).items,
    (await feed.list({ sort: "discovery", following: true })).items);
  const keys = Object.keys(page.items[4]!).join(",");
  assert.doesNotMatch(keys, /cohort|followerCount|reason|preference|candidate|score|exploration/i);
  const initial = await choices.read({ viewerId: viewer });
  const saved = await choices.save({ viewerId: viewer, preferences: {
    ...initial.preferences, languages: ["pl"], more: [], less: ["art"],
  } });
  const filtered = await feed.list({ ...input, limit: 20 });
  assert.ok(!filtered.items.some(p => p.id === id("post-hidden-count")));
  assert.notEqual(filtered.items[4]?.id, id("post-small"), "no new-voice slot for a Less topic");
  await choices.save({ viewerId: viewer, preferences: { revision: saved.revision, languages: [], more: [], less: [] } });
  assert.equal((await feed.list(input)).items[4]?.id, id("post-small"));
  if (process.env.MEASURE_DISCOVERY === "1") {
    const samples = { recommended: [] as number[], discovery: [] as number[] };
    for (let i = 0; i < 24; i++) {
      const modes = i % 2 ? ["recommended", "discovery"] as const : ["discovery", "recommended"] as const;
      for (const sort of modes) {
        const start = performance.now();
        await feed.list({ ...input, sort });
        if (i >= 4) samples[sort].push(performance.now() - start);
      }
    }
    for (const [mode, times] of Object.entries(samples)) {
      times.sort((a,b) => a-b);
      t.diagnostic(mode + " local caller, n=" + times.length + ": p50=" + times[9]!.toFixed(1) + "ms p95=" + times[18]!.toFixed(1) + "ms");
    }
  }
});
