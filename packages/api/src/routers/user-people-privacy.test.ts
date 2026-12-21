import assert from "node:assert/strict";
import { test } from "node:test";

import { t } from "../index";
import { userRouter } from "./user";

const viewer = "viewer";
const unavailable = ["outgoing-block", "incoming-block", "deactivated", "deleting", "suspended"];
const people = [...unavailable, "muted", "private", "restricted", "public"].map(id => ({
  id,
  name: "Example " + id,
  username: id,
  image: null,
  createdAt: new Date("2024-01-01"),
  bio: id === "private" ? "unsearchable" : null,
  isPrivate: id === "private",
  suspendedUntil: id === "suspended" ? new Date("2100-01-01") : null,
  _count: { followers: 8, following: 12, posts: 45 },
}));

function makeCaller(failPolicyRead = false, window = people) {
  const account = (id: string) => id === "network-owner"
    ? { ...people.at(-1), id }
    : people.find(person => person.id === id);
  const db = {
    user: {
      findFirst: async ({ where }: { where: { id?: string; username?: string } }) =>
        account(where.id ?? where.username ?? ""),
      findUnique: async ({ where }: { where: { id?: string; username?: string } }) => account(where.id ?? where.username ?? ""),
      findMany: async () => window,
    },
    accountState: {
      findMany: async () => {
        if (failPolicyRead) throw Object.assign(new Error("Missing table"), { code: "P2021" });
        return [
          { userId: "deactivated", deactivatedAt: new Date() },
          { userId: "restricted", fieldVisibility: { followers: "onlyMe" } },
        ];
      },
    },
    accountDeletion: {
      findMany: async ({ where }: { where: { cancelledAt: null; completedAt: null } }) => {
        assert.equal(where.cancelledAt, null);
        assert.equal(where.completedAt, null);
        return [{ userId: "deleting" }];
      },
    },
    blockedUser: {
      findMany: async () => [
        { blockerId: viewer, blockedId: "outgoing-block" },
        { blockerId: "incoming-block", blockedId: viewer },
      ],
    },
    mutedUser: { findMany: async () => [{ mutedId: "muted" }] },
    follow: {
      findUnique: async () => ({ followerId: viewer }),
      deleteMany: async () => ({ count: 1 }),
      count: async () => assert.fail("Restricted follower count should not be queried"),
      findMany: async ({ include, select }: { include?: unknown; select?: { follower?: unknown } }) =>
        include || select?.follower ? people.map(person => ({ follower: person, following: person })) : [],
      groupBy: async () => people.map(person => ({ followingId: person.id })),
    },
    followRequest: { findUnique: async () => null },
    $queryRaw: async () => [{ authorId: "public", total: 2 }],
  };
  return t.createCallerFactory(userRouter)({ db, session: { user: { username: "fixture_user", id: viewer } } } as never);
}

test("all discovery surfaces filter account state, both blocks and mutes before returning cards", async () => {
  const api = makeCaller();
  for (const result of [await api.suggestions(), await api.trendingPeople()]) {
    assert.deepEqual(result.map(person => person.id), ["restricted", "public"]);
    assert.equal(result[0]?.followerCount, null);
    assert.equal(result[1]?.followerCount, 8);
    assert.equal(result[1]?.postCount, 2);
    assert.ok(result.every(person => !("_count" in person) && !("suspendedUntil" in person)));
  }
  const visible = await api.search({ query: "example" });
  assert.deepEqual(visible.map(person => person.id), ["private", "restricted", "public"]);
  assert.equal(visible[0]?.bio, null);
  assert.equal(visible[0]?.postCount, null);
  assert.equal(visible[0]?.followerCount, null);
  assert.deepEqual(await api.search({ query: "unsearchable" }), []);
});

test("restricted targets are absent from profile, follow actions and both follow lists", async () => {
  const api = makeCaller();
  for (const userId of unavailable) {
    await assert.rejects(api.profile({ username: userId }), { code: "NOT_FOUND" });
    await assert.rejects(api.toggleFollow({ userId }), { code: "NOT_FOUND" });
    assert.deepEqual(await api.followers({ userId }), { items: [], nextOffset: null });
    assert.deepEqual(await api.following({ userId }), { items: [], nextOffset: null });
  }
  assert.equal((await api.profile({ userId: "muted" })).id, "muted");
  assert.equal((await api.profile({ userId: "private" })).bio, null);
});

test("third-party network edges, mutuals and unfollow responses respect follower privacy", async () => {
  const api = makeCaller();
  for (const result of [await api.followers({ userId: "network-owner" }), await api.following({ userId: "network-owner" })]) {
    assert.deepEqual(result.items.map(person => person.id), ["public"]);
    assert.equal(result.items[0]?.postCount, 2);
  }
  const profile = await api.profile({ userId: "network-owner" });
  assert.deepEqual(profile.mutualFollowers, [{ id: "public", name: "Example public", username: "public", image: null }]);
  assert.equal(profile.postCount, 0);
  assert.equal((await api.profile({ userId: "public" })).postCount, 2);
  assert.equal((await api.toggleFollow({ userId: "restricted" })).followerCount, null);
});

test("missing policy tables cannot silently restore public defaults", async () => {
  const api = makeCaller(true);
  await assert.rejects(api.search({ query: "example" }));
  await assert.rejects(api.profile({ userId: "public" }));
  await assert.rejects(api.followers({ userId: "public" }));
});

test("exact usernames outside the discovery window still pass through the same viewer policy", async () => {
  const api = makeCaller(false, []);
  for (const query of ["@PUBLIC", "public", "from:@public"]) {
    assert.deepEqual((await api.search({ query })).map(row => row.id), ["public"]);
  }
  for (const query of ["@muted", "@suspended", "@deleting", "@deactivated", "@unknown"]) {
    assert.deepEqual(await api.search({ query }), []);
  }
  const [locked] = await api.search({ query: "@private" });
  assert.equal(locked?.bio, null);
  assert.equal(locked?.followerCount, null);
  await assert.rejects(makeCaller(true, []).search({ query: "@public" }));
});

test("an exact username outranks substring matches once without disclosing a blocked account", async () => {
  const needle = { ...people.at(-1)!, id: "another", username: "public_name", name: "Public" };
  const api = makeCaller(false, [needle, ...people]);
  assert.deepEqual((await api.search({ query: "PUBLIC" })).map(row => row.id), ["public", "another"]);
  assert.deepEqual((await api.search({ query: "@PUBLIC" })).map(row => row.id), ["public"]);
  assert.deepEqual(await api.search({ query: "@" }), []);
});
