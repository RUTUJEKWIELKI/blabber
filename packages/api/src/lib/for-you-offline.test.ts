import assert from "node:assert/strict";
import test from "node:test";

import {
  FOR_YOU_SOURCE_LIMITS, FOR_YOU_WEIGHTS, rankForYouOffline,
  type CandidatePools, type EligibleFeatures,
} from "./for-you-offline";
import { rankFeed } from "./feed-ranking";

const DAY = 86_400_000;
const NOW = 20 * DAY;

const features = (authorId: string, extra?: Partial<EligibleFeatures>): EligibleFeatures => ({
  authorId,
  publishedAtMs: NOW,
  topic: null,
  interest: 0,
  relationship: 0,
  usefulEngagedPeople: 0,
  ...extra,
});

function setup(pools: Partial<CandidatePools>) {
  const allPools = { graph: [], interests: [], fresh: [], underexposed: [], ...pools };
  const ids = [...new Set(Object.values(allPools).flat())];
  return {
    pools: allPools,
    asOfMs: NOW,
    publicDiscovery: new Set(ids),
    eligible: new Map(ids.map((id) => [id, features(id)])),
  };
}

test("caps the four source windows before deduplication and retains source attribution", () => {
  const ids = (source: string, count: number) => ["both", ...Array.from({ length: count }, (_, n) => source + n)];
  const input = setup({
    graph: ids("g", 65), interests: ids("i", 55), fresh: ids("f", 35), underexposed: ids("u", 25),
  });
  const result = rankForYouOffline(input);
  assert.deepEqual(FOR_YOU_SOURCE_LIMITS, { graph: 60, interests: 50, fresh: 30, underexposed: 20 });
  assert.equal(result.length, 157);
  assert.equal(new Set(result.map(({ id }) => id)).size, 157);
  assert.deepEqual(result.find(({ id }) => id === "both")?.sources, ["graph", "interests", "fresh", "underexposed"]);
  for (const [prefix, cap] of [["g", 60], ["i", 50], ["f", 30], ["u", 20]] as const) {
    assert.ok(result.some(({ id }) => id === prefix + (cap - 2)));
    assert.ok(!result.some(({ id }) => id === prefix + (cap - 1)));
  }
  const duplicate = setup({ graph: [...Array<string>(60).fill("a"), "over-budget"] });
  assert.deepEqual(rankForYouOffline(duplicate).map(({ id }) => id), ["a"]);
});

test("rejects unapproved IDs and restricts a visible nonpublic post to proven graph placement", () => {
  const input = setup({
    graph: ["allowed-private", "not-authorized"],
    interests: ["allowed-private", "not-public"],
    fresh: ["not-authorized", "safe"],
    underexposed: ["allowed-private", "not-public", "not-authorized"],
  });
  input.eligible.delete("not-authorized");
  input.publicDiscovery.delete("allowed-private");
  input.publicDiscovery.delete("not-public");
  input.eligible.set("not-public", {
    ...features("n"),
    get interest(): number { throw new Error("Nonpublic discovery features were read"); },
  });
  const result = rankForYouOffline(input);
  assert.deepEqual(result.map(({ id }) => id).sort(), ["allowed-private", "safe"]);
  const graphPost = result.find(({ id }) => id === "allowed-private");
  assert.deepEqual(graphPost?.sources, ["graph"]);
  assert.equal(graphPost?.explorationSlot, false);
  assert.equal(graphPost?.score, FOR_YOU_WEIGHTS.freshness);
  // An ID previously kept in the source snapshot is denied after its
  // current viewer approval disappears, regardless of old source signal.
  input.eligible.delete("safe");
  assert.deepEqual(rankForYouOffline(input).map(({ id }) => id), ["allowed-private"]);
});

test("normalizes the requested weights and bounds malformed, future and viral signals", () => {
  const input = setup({ graph: ["recent", "older", "all", "extreme", "unknown", "future"], underexposed: ["all"] });
  input.eligible.set("older", features("o", { publishedAtMs: NOW - DAY }));
  input.eligible.set("all", features("all", { interest: 1, relationship: 1, usefulEngagedPeople: 15 }));
  input.eligible.set("extreme", features("e", { interest: -1, relationship: 9, usefulEngagedPeople: 100_000 }));
  input.eligible.set("unknown", features("u", { interest: NaN, relationship: Infinity, usefulEngagedPeople: -5 }));
  input.eligible.set("future", features("f", { publishedAtMs: NOW + 1 }));
  const scores = new Map(rankForYouOffline(input).map(({ id, score }) => [id, score]));
  assert.deepEqual(FOR_YOU_WEIGHTS, {
    interest: 0.3, relationship: 0.25, freshness: 0.2, usefulEngagement: 0.15, exploration: 0.1,
  });
  assert.ok(Math.abs((scores.get("all") ?? -1) - 1) < 1e-10);
  assert.equal(scores.get("recent"), 0.2);
  assert.equal(scores.get("older"), 0.1);
  assert.equal(scores.get("extreme"), 0.6);
  assert.equal(scores.get("unknown"), 0.2);
  assert.ok(!scores.has("future"));
  assert.deepEqual(rankForYouOffline({ ...input, asOfMs: NaN }), []);
});

test("reserves up to two positions for distinct underexposed authors per page when viable", () => {
  const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => prefix + n);
  const input = setup({ graph: ids("graph", 52), underexposed: ids("underexposed", 12) });
  const result = rankForYouOffline(input);
  for (const page of [result.slice(0, 20), result.slice(20, 40)]) {
    assert.deepEqual(page.flatMap((row, i) => row.explorationSlot ? [i] : []), [4, 14]);
    assert.equal(new Set(page.filter((row) => row.explorationSlot).map(({ id }) =>
      input.eligible.get(id)?.authorId)).size, 2);
    assert.ok(page.filter((row) => row.explorationSlot).every((row) => row.sources.includes("underexposed")));
  }
  assert.equal(result.length, 64, "sparse fallbacks must not strand eligible rows");
});

test("caps first-ten concentration and avoids adjacent authors with diversity available", () => {
  const popular = Array.from({ length: 10 }, (_, n) => "popular" + n);
  const sameTopic = Array.from({ length: 10 }, (_, n) => "sameTopic" + n);
  const alternatives = Array.from({ length: 10 }, (_, n) => "alternative" + n);
  const input = setup({ graph: [...popular, ...sameTopic, ...alternatives] });
  for (const id of popular) input.eligible.set(id, features("one", { topic: "same", interest: 1 }));
  for (const id of sameTopic) input.eligible.set(id, features(id, { topic: "same", interest: 0.9 }));
  const result = rankForYouOffline(input);
  const head = result.slice(0, 10).map(({ id }) => input.eligible.get(id)!);
  assert.ok(head.filter(({ authorId }) => authorId === "one").length <= 2);
  assert.ok(head.filter(({ topic }) => topic === "same").length <= 3);
  assert.equal(head.some(({ authorId }, i) => authorId === head[i - 1]?.authorId), false);
  assert.equal(result.length, 30);
});

test("stays deterministic, preserves the input and relaxes diversity in a tiny pool", () => {
  const input = setup({ underexposed: ["b", "c", "a"] });
  for (const id of ["a", "b", "c"]) input.eligible.set(id, features("same"));
  const original = [...input.pools.underexposed];
  const first = rankForYouOffline(input);
  const second = rankForYouOffline({ ...input, pools: { ...input.pools, underexposed: [...original].reverse() } });
  assert.deepEqual(first, second, "same signals produce the same offline A/A result");
  assert.deepEqual(first.map(({ id }) => id), ["c", "b", "a"]);
  assert.equal(first.filter(({ explorationSlot }) => explorationSlot).length, 1);
  assert.deepEqual(input.pools.underexposed, original);
});

test("offline comparison: a matched candidate outside the chronological window can appear on page one", () => {
  const recent = Array.from({ length: 20 }, (_, n) => "recent" + n);
  const older = "older-match";
  const baseline = rankFeed(recent.map((id) => ({
    id, authorId: id, createdAt: new Date(NOW), content: "A new post",
    _count: { likes: 0, reposts: 0 },
  })), {
    mode: "recommended", now: new Date(NOW),
    followingIds: new Set<string>(), followedTags: new Set<string>(),
  });
  const input = setup({ fresh: recent, interests: [older] });
  input.eligible.set(older, features(older, { interest: 1, publishedAtMs: NOW - 2 * DAY }));
  assert.ok(!baseline.some(({ id }) => id === older));
  assert.equal(rankForYouOffline(input)[0]?.id, older);
});
