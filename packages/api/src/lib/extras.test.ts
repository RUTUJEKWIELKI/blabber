import assert from "node:assert/strict";
import { test } from "node:test";

import {
  aggregateWrapped,
  bucketByDay,
  groupSharedInterests,
  groupStories,
  INTEREST_SLUGS,
  matchesCustomFeed,
  MAX_INTERESTS,
  normalizeCustomFeedDef,
  normalizeTags,
  rankPeople,
  scoreSharedInterests,
  sharedInterests,
  slugsInText,
  validateInterestSlugs,
  type StoryRow,
} from "./extras";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/extras.test.ts
// (packages/api has no test runner of its own; everything here is pure —
// fake rows in, assertions out, no DB.)

test("interest catalog has 24 unique slugs", () => {
  assert.equal(INTEREST_SLUGS.length, 24);
  assert.equal(new Set(INTEREST_SLUGS).size, 24);
});

test("validateInterestSlugs dedupes, lowercases, caps and reports invalid", () => {
  const { slugs, invalid } = validateInterestSlugs([
    "Music",
    "music",
    " film ",
    "underwater-basket-weaving",
    "",
    "nope",
    "nope",
  ]);
  assert.deepEqual(slugs, ["music", "film"]);
  assert.deepEqual(invalid, ["underwater-basket-weaving", "nope"]);

  const many = validateInterestSlugs([...INTEREST_SLUGS]);
  assert.equal(many.slugs.length, MAX_INTERESTS);
  assert.deepEqual(many.invalid, []);
});

test("sharedInterests returns the intersection in catalog order", () => {
  assert.deepEqual(sharedInterests(["film", "music", "tech"], ["tech", "music"]), [
    "music",
    "tech",
  ]);
  assert.deepEqual(sharedInterests(["music"], ["film"]), []);
  assert.deepEqual(sharedInterests([], ["music"]), []);
});

test("scoreSharedInterests rewards coverage and similarity, 0 when disjoint", () => {
  assert.equal(scoreSharedInterests(["music"], ["film"]), 0);
  assert.equal(scoreSharedInterests([], ["music"]), 0);
  // Identical sets score 100.
  assert.equal(scoreSharedInterests(["music", "film"], ["film", "music"]), 100);
  // Sharing all of mine beats sharing the same count out of a longer list.
  const focused = scoreSharedInterests(["music", "film"], ["music", "film", "tech", "art"]);
  const diluted = scoreSharedInterests(
    ["music", "film", "tech", "art", "sport", "books"],
    ["music", "film"],
  );
  assert.ok(focused > diluted, `${focused} should beat ${diluted}`);
  // More shared interests score higher, all else equal.
  assert.ok(
    scoreSharedInterests(["music", "film", "tech"], ["music", "film", "tech"]) >
      scoreSharedInterests(["music", "film", "tech"], ["music"]),
  );
});

test("rankPeople drops non-matches and orders by score, then followers", () => {
  const mine = ["music", "film", "tech"];
  const ranked = rankPeople(mine, [
    { id: "none", slugs: ["sport"], followerCount: 9999 },
    { id: "one", slugs: ["music"], followerCount: 500 },
    { id: "three", slugs: ["music", "film", "tech"], followerCount: 1 },
    { id: "two-a", slugs: ["music", "film"], followerCount: 10 },
    { id: "two-b", slugs: ["music", "tech"], followerCount: 50 },
  ]);
  assert.deepEqual(
    ranked.map((p) => p.id),
    ["three", "two-b", "two-a", "one"],
  );
  assert.deepEqual(ranked[0]?.shared, ["music", "film", "tech"]);
  assert.equal(ranked[0]?.score, 100);
  assert.equal(rankPeople(mine, [{ id: "x", slugs: ["music"] }], 0).length, 0);
});

test("slugsInText matches whole words and hashtags, not substrings", () => {
  assert.deepEqual(slugsInText("Music lovers & #film nights", ["music", "film", "tech"]), [
    "music",
    "film",
  ]);
  assert.deepEqual(slugsInText("A musical evening", ["music"]), []);
  assert.deepEqual(slugsInText("", ["music"]), []);
  // Only slugs I actually have are reported.
  assert.deepEqual(slugsInText("music film tech", ["tech"]), ["tech"]);
});

test("groupSharedInterests counts members per shared slug with a cap", () => {
  const { shared, score } = groupSharedInterests(
    ["music", "film", "tech"],
    [["music"], ["music", "film"], ["sport"], ["music", "music"]],
  );
  assert.deepEqual(shared, ["music", "film"]);
  assert.equal(score, 3 + 1);

  const huge = groupSharedInterests(
    ["music"],
    Array.from({ length: 50 }, () => ["music"]),
  );
  assert.equal(huge.score, 5);
  assert.deepEqual(groupSharedInterests(["music"], [["film"]]), { shared: [], score: 0 });
});

test("normalizeCustomFeedDef lowercases, strips # and dedupes", () => {
  const def = normalizeCustomFeedDef({
    hashtags: ["#Music", "music", " #Film "],
    words: [" Vinyl ", "vinyl", ""],
    authorIds: ["u1", "u1", " u2 "],
  });
  assert.deepEqual(def, { hashtags: ["music", "film"], words: ["vinyl"], authorIds: ["u1", "u2"] });
});

test("matchesCustomFeed matches author, exact hashtag or word", () => {
  const def = normalizeCustomFeedDef({
    hashtags: ["music"],
    words: ["vinyl"],
    authorIds: ["u1"],
  });
  assert.equal(matchesCustomFeed({ content: "hello", authorId: "u1" }, def), true);
  assert.equal(matchesCustomFeed({ content: "new #Music drop", authorId: "u2" }, def), true);
  assert.equal(matchesCustomFeed({ content: "spinning VINYL tonight", authorId: "u2" }, def), true);
  // #musical is not #music.
  assert.equal(matchesCustomFeed({ content: "a #musical evening", authorId: "u2" }, def), false);
  assert.equal(matchesCustomFeed({ content: "unrelated", authorId: "u2" }, def), false);
  assert.equal(
    matchesCustomFeed(
      { content: "anything", authorId: "u1" },
      { hashtags: [], words: [], authorIds: [] },
    ),
    false,
  );
});

test("groupStories puts me first, then unseen, stories oldest first", () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 14, hour));
  const row = (id: string, userId: string, hour: number): StoryRow => ({
    id,
    userId,
    mediaUrl: null,
    text: id,
    background: null,
    createdAt: at(hour),
    expiresAt: at(hour + 24),
  });
  const groups = groupStories(
    [row("a2", "alice", 10), row("b1", "bob", 12), row("me1", "me", 8), row("a1", "alice", 9)],
    "me",
    new Set(["b1"]),
  );
  assert.deepEqual(
    groups.map((g) => g.userId),
    ["me", "alice", "bob"],
  );
  assert.deepEqual(
    groups[1]?.stories.map((s) => s.id),
    ["a1", "a2"],
  );
  assert.equal(groups[0]?.stories[0]?.mine, true);
  assert.equal(groups[2]?.stories[0]?.seen, true);
  assert.equal(groups[1]?.stories[0]?.seen, false);
});

test("aggregateWrapped counts the year, hashtags, most liked and active days", () => {
  const stats = aggregateWrapped({
    year: 2026,
    posts: [
      { id: "p1", content: "hi #music #film", parentId: null, createdAt: new Date("2026-01-05T10:00:00Z"), likeCount: 3 },
      { id: "p2", content: "more #music", parentId: null, createdAt: new Date("2026-01-05T12:00:00Z"), likeCount: 9 },
      { id: "r1", content: "reply #music", parentId: "p1", createdAt: new Date("2026-03-01T09:00:00Z"), likeCount: 50 },
      { id: "old", content: "#music last year", parentId: null, createdAt: new Date("2025-12-31T23:00:00Z"), likeCount: 99 },
    ],
    activityDates: [new Date("2026-06-15T08:00:00Z"), new Date("2025-06-15T08:00:00Z")],
  });
  assert.equal(stats.posts, 2);
  assert.deepEqual(stats.topHashtags, [
    { tag: "music", count: 2 },
    { tag: "film", count: 1 },
  ]);
  // Replies and other years never win most-liked.
  assert.equal(stats.mostLikedPost?.id, "p2");
  assert.equal(stats.mostLikedPost?.likeCount, 9);
  // Jan 5 (posts), Mar 1 (reply), Jun 15 (activity) = 3 distinct days.
  assert.equal(stats.activeDays, 3);
});

test("aggregateWrapped handles an empty year", () => {
  const stats = aggregateWrapped({ year: 2026, posts: [] });
  assert.deepEqual(stats, { posts: 0, topHashtags: [], mostLikedPost: null, activeDays: 0 });
});

test("bucketByDay zero-fills the last 14 UTC days ending today", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const buckets = bucketByDay({
    now,
    postDates: [new Date("2026-12-14T01:00:00Z"), new Date("2026-12-01T23:00:00Z"), new Date("2026-11-01T00:00:00Z")],
    likeDates: [new Date("2026-12-14T02:00:00Z"), new Date("2026-12-14T03:00:00Z")],
  });
  assert.equal(buckets.length, 14);
  assert.equal(buckets[0]?.date, "2026-12-01");
  assert.equal(buckets[0]?.posts, 1);
  assert.deepEqual(buckets.at(-1), { date: "2026-12-14", posts: 1, likes: 2 });
  assert.equal(buckets[5]?.posts, 0);
});

test("normalizeTags trims, lowercases, dedupes and caps", () => {
  assert.deepEqual(normalizeTags([" Work ", "work", "Ideas", ""]), ["work", "ideas"]);
  assert.equal(normalizeTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 10);
});
