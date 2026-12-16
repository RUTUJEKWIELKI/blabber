import assert from "node:assert/strict";
import test from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import {
  aggregateRegions, aggregateRewind, autoThemeAt, canReadJournal, challengeState,
  didYouMean, digestPeriod, digestSummary, goalProgress, groupNotifications,
  highlightSegments, inMinuteWindow, isPermutation, levenshtein,
  partitionNotifications, runSearchAlerts, runWeeklyDigests, tallyPoll,
  validateBallot,
} from "./beta5";

test("quiet window wraps past midnight", () => {
  assert.equal(inMinuteWindow(23 * 60, 22 * 60, 7 * 60), true);
  assert.equal(inMinuteWindow(6 * 60, 22 * 60, 7 * 60), true);
  assert.equal(inMinuteWindow(12 * 60, 22 * 60, 7 * 60), false);
  assert.equal(inMinuteWindow(12 * 60, null, 7 * 60), false);
  assert.equal(autoThemeAt(8 * 60, 7 * 60, 19 * 60), "light");
  assert.equal(autoThemeAt(20 * 60, 7 * 60, 19 * 60), "dark");
});

test("groupNotifications groups by type and day", () => {
  const groups = groupNotifications([
    { id: "1", type: "LIKE", createdAt: "2026-12-14T10:00:00Z", readAt: null },
    { id: "2", type: "LIKE", createdAt: "2026-12-14T11:00:00Z", readAt: "2026-12-14T12:00:00Z" },
    { id: "3", type: "FOLLOW", createdAt: "2026-12-13T09:00:00Z", readAt: null },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]!.type, "LIKE");
  assert.equal(groups[0]!.count, 2);
  assert.equal(groups[0]!.unread, 1);
});

test("partitionNotifications splits snoozed and muted", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const rows = [
    { id: "a", type: "LIKE", createdAt: now, postId: "p1" },
    { id: "b", type: "REPLY", createdAt: now, postId: "p2", threadKey: "root" },
    { id: "c", type: "FOLLOW", createdAt: now },
  ];
  const out = partitionNotifications(rows, {
    snoozedUntil: new Map([["a", new Date("2026-12-15T12:00:00Z")]]),
    mutedThreads: new Set(["root"]), now,
  });
  assert.deepEqual(out.snoozed.map((r) => r.id), ["a"]);
  assert.deepEqual(out.muted.map((r) => r.id), ["b"]);
  assert.deepEqual(out.visible.map((r) => r.id), ["c"]);
});

test("digest summary + period", () => {
  const s = digestSummary([
    { type: "LIKE", postId: "p1" }, { type: "LIKE", postId: "p1" }, { type: "FOLLOW" },
  ]);
  assert.equal(s.total, 3);
  assert.equal(s.byType.LIKE, 2);
  assert.equal(s.topPostId, "p1");
  const { periodStart, periodEnd } = digestPeriod(new Date("2026-12-14T15:00:00Z"));
  assert.equal(periodEnd.toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(periodStart.toISOString(), "2026-12-07T00:00:00.000Z");
});

test("levenshtein + didYouMean", () => {
  assert.equal(levenshtein("kot", "kot"), 0);
  assert.equal(levenshtein("reading", "reding"), 1);
  assert.deepEqual(didYouMean("reding", ["reading", "cooking", "redingx"]), ["reading"]);
  assert.deepEqual(didYouMean("ab", ["abc"]), []);
});

test("highlightSegments marks hits", () => {
  assert.deepEqual(highlightSegments("Hello Reading world", "reading"), [
    { text: "Hello ", hit: false }, { text: "Reading", hit: true }, { text: " world", hit: false },
  ]);
  assert.deepEqual(highlightSegments("abc", ""), [{ text: "abc", hit: false }]);
});

test("tallyPoll ranked uses Borda, multi counts voters", () => {
  const ranked = tallyPoll("ranked", ["a", "b", "c"], [
    { optionId: "a", userId: "u1", rank: 1 }, { optionId: "b", userId: "u1", rank: 2 },
    { optionId: "b", userId: "u2", rank: 1 }, { optionId: "a", userId: "u2", rank: 2 },
  ]);
  assert.equal(ranked.find((r) => r.optionId === "a")!.score, 5);
  assert.equal(ranked.find((r) => r.optionId === "b")!.score, 5);
  assert.equal(ranked.find((r) => r.optionId === "c")!.votes, 0);
  const multi = tallyPoll("multi", ["a", "b"], [
    { optionId: "a", userId: "u1" }, { optionId: "b", userId: "u1" }, { optionId: "a", userId: "u2" },
  ]);
  assert.equal(multi[0]!.percent, 100);
  assert.equal(multi[1]!.percent, 50);
});

test("validateBallot rejects bad ballots", () => {
  assert.equal(validateBallot("single", ["a", "b"], [{ optionId: "a" }, { optionId: "b" }]), "single-only");
  assert.equal(validateBallot("ranked", ["a", "b"], [{ optionId: "a", rank: 2 }]), "bad-ranks");
  assert.equal(validateBallot("multi", ["a"], [{ optionId: "x" }]), "unknown-option");
  assert.equal(validateBallot("ranked", ["a", "b"], [{ optionId: "b", rank: 1 }, { optionId: "a", rank: 2 }]), null);
});

test("challengeState + goalProgress", () => {
  const c = { startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-31T00:00:00Z", goalCount: 10 };
  assert.deepEqual(challengeState(c, 10, new Date("2026-12-14T00:00:00Z")),
    { phase: "active", percent: 100, done: true });
  assert.equal(challengeState(c, 0, new Date("2027-01-05T00:00:00Z")).phase, "ended");
  assert.equal(goalProgress([
    { userId: "u1", progress: 10, createdAt: "2026-12-01T00:00:00Z" },
    { userId: "u1", progress: 80, createdAt: "2026-12-10T00:00:00Z" },
    { userId: "u2", progress: 40, createdAt: "2026-12-10T00:00:00Z" },
  ]), 60);
});

test("aggregateRegions folds small regions, journal ACL", () => {
  assert.deepEqual(aggregateRegions(
    [{ region: "Mazovia" }, { region: "Mazovia" }, { region: "Silesia" }], 2,
  ), [{ region: "Mazovia", count: 2 }, { region: "", count: 1 }]);
  const entry = { userId: "a", visibility: "followers", sharedWith: ["x"] };
  assert.equal(canReadJournal(entry, "x", false), true);
  assert.equal(canReadJournal(entry, "y", true), true);
  assert.equal(canReadJournal(entry, "y", false), false);
  assert.equal(canReadJournal({ ...entry, visibility: "private" }, "y", true), false);
});

test("aggregateRewind + isPermutation", () => {
  const r = aggregateRewind({
    posts: [
      { id: "1", content: "hi #reading #books", createdAt: "2026-01-05T00:00:00Z", likeCount: 3 },
      { id: "2", content: "#reading again", createdAt: "2026-02-05T00:00:00Z", likeCount: 9 },
    ],
    activityDates: ["2026-02-06T00:00:00Z"],
  });
  assert.equal(r.posts, 2);
  assert.equal(r.activeDays, 3);
  assert.deepEqual(r.topHashtags[0], { tag: "reading", count: 2 });
  assert.equal(r.mostLikedPost?.id, "2");
  assert.equal(isPermutation(["a", "b"], ["b", "a"]), true);
  assert.equal(isPermutation(["a", "b"], ["b", "b"]), false);
});

test("runWeeklyDigests creates digest only on digest day, idempotent", async () => {
  const created: unknown[] = [];
  const db = {
    ...notificationFixture().db,
    notificationPref: { findMany: async () => [{ userId: "u1", digestDay: 1 }, { userId: "u2", digestDay: 3 }] },
    notification: { findMany: async () => [{ actorId: "reader", type: "LIKE", postId: "p1" }] },
    notificationDigest: { create: async ({ data }: never) => { created.push(data); } },
  };
  // 2026-12-14 is a Monday (UTC day 1).
  const out = await runWeeklyDigests(db, new Date("2026-12-14T10:00:00Z"));
  assert.equal(out.created, 1);
  assert.equal(created.length, 1);
});

test("runSearchAlerts counts new matches and advances watermark", async () => {
  const alerts: unknown[] = []; const updates: unknown[] = [];
  const { db: policy, metadata } = notificationFixture(["one", "two", "three", "four", "five"]);
  metadata[4]!.visibility = "onlyMe";
  const db = {
    ...policy,
    savedSearch: {
      findMany: async () => [{ id: "s1", userId: "u1", query: "#reading", filters: {}, lastAlertAt: null, createdAt: new Date("2026-12-01T00:00:00Z") }],
      update: async (arg: never) => { updates.push(arg); },
    },
    searchAlert: { create: async ({ data }: never) => { alerts.push(data); } },
  };
  const out = await runSearchAlerts(db, new Date("2026-12-14T10:00:00Z"));
  assert.equal(out.alerts, 1);
  assert.equal((alerts[0] as { newCount: number }).newCount, 4);
  assert.equal(updates.length, 1);
});
