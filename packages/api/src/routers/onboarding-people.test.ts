import assert from "node:assert/strict";
import { test } from "node:test";

import { t } from "../index";
import { userRouter } from "./user";

const denied = ["hidden", "nobody", "followers", "missing", "unknown", "null-flag"];
const excluded = ["private", "followed", "muted", "blocked", "deactivated", "deleting", "suspended"];
const ids = ["popular", ...denied, ...excluded, "extended", "both"];
const people = ids.map(id => ({
  id, username: id, name: id, image: null, bio: null, isPrivate: id === "private",
  suspendedUntil: id === "suspended" ? new Date("2100-01-01") : null,
  _count: { followers: id === "popular" ? 300 : 0 },
}));

function fixture(mode: "saved" | "none" | "error" | "unavailable" = "saved") {
  let selections = 0;
  let windows = 0;
  const catalog = (slug: string) => ({
    findMany: async ({ where, take }: { where: { userId: unknown; slug?: { in: string[] } }; take?: number }) => {
      if (typeof where.userId === "string") {
        assert.equal(where.userId, "reader");
        selections++;
        return mode === "none" ? [{ slug: "non-catalog" }] : [{ slug }, { slug: "non-catalog" }];
      }
      windows++;
      assert.deepEqual(where.userId, { not: "reader" });
      assert.deepEqual(where.slug?.in, [slug]);
      assert.equal(take, 100);
      return ids.filter(id => id !== "popular" && (id !== "extended" || slug === "chess"))
        .map(userId => ({ userId, slug }));
    },
  });
  const db = {
    user: {
      findUnique: async () => null,
      findMany: async ({ where, select }: {
        where: { id: { not: string; in?: string[] }; isPrivate: boolean; followers: unknown };
        select: { name?: true };
      }) => {
        assert.equal(where.id.not, "reader");
        assert.equal(where.isPrivate, false);
        assert.deepEqual(where.followers, { none: { followerId: "reader" } });
        if (!select.name) return ["popular", ...denied].map(id => ({ id }));
        if (!where.id.in) return [people[0]];
        assert.ok(denied.every(id => !where.id.in?.includes(id)));
        // Simulate account/follow changes between selection and projection.
        return people.filter(person => where.id.in?.includes(person.id));
      },
    },
    userInterest: catalog("gaming"),
    userInterestExt: catalog("chess"),
    userUniquePrefs: {
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) => {
        if (mode === "error") throw new Error("Policy unavailable");
        if (mode === "unavailable") return [];
        return where.userId.in.filter(id => id !== "missing").map(userId => ({
          userId, hideFromMatches: userId === "null-flag" ? null : userId === "hidden",
          interestsVisibility: ["nobody", "followers", "unknown"].includes(userId) ? userId : "everyone",
        }));
      },
    },
    accountState: { findMany: async () => [{ userId: "deactivated", deactivatedAt: new Date() }] },
    accountDeletion: { findMany: async () => [{ userId: "deleting" }] },
    blockedUser: { findMany: async () => [{ blockerId: "blocked", blockedId: "reader" }] },
    mutedUser: { findMany: async () => [{ mutedId: "muted" }] },
    follow: { findMany: async () => [{ followingId: "followed" }] },
    $queryRaw: async () => [],
  };
  const api = t.createCallerFactory(userRouter)({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never);
  return { api, counts: () => ({ selections, windows }) };
}

test("onboarding uses both saved catalogs outside the popularity window and keeps people policy", async () => {
  const { api, counts } = fixture();
  const result = await api.suggestions({ limit: 6, basis: "interests" });
  assert.deepEqual(result.map(card => card.id), ["both", "extended", "popular"]);
  assert.deepEqual(counts(), { selections: 2, windows: 2 });
  for (const card of result) {
    assert.deepEqual(Object.keys(card).sort(), [
      "bio", "followerCount", "id", "image", "isFollowing", "isSelf", "name", "postCount", "username",
    ]);
  }
});

test("missing and unavailable preferences cannot restore default discovery", async () => {
  assert.deepEqual(await fixture("unavailable").api.suggestions({ basis: "interests" }), []);
  await assert.rejects(fixture("error").api.suggestions({ basis: "interests" }), /Policy unavailable/);
});

test("skipping interests uses eligible popular accounts without inventing match signals", async () => {
  const { api, counts } = fixture("none");
  assert.deepEqual((await api.suggestions({ basis: "interests" })).map(card => card.id), ["popular"]);
  assert.deepEqual(counts(), { selections: 2, windows: 0 });
});

test("ordinary callers do not read interests and unsupported bases are rejected", async () => {
  const { api, counts } = fixture("error");
  assert.deepEqual((await api.suggestions({ limit: 1 })).map(card => card.id), ["popular"]);
  await assert.rejects(api.suggestions({ basis: "locale" } as never), { code: "BAD_REQUEST" });
  assert.deepEqual(counts(), { selections: 0, windows: 0 });
});
