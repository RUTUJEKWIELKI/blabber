import assert from "node:assert/strict";
import { test } from "node:test";

import { acceptsDiscoveryLanguage, discoveryPlan, surfaceSmallCreators } from "./for-you-discovery";
import { prepareRecommendations } from "./feed-ranking";
import type { FeedPreferences } from "./feed-preferences";

const now = new Date("2026-02-01T10:00:00Z");
const base = (id: string, text = "A guide to city walks #art") => ({
  id, authorId: id, content: text, parentId: null, createdAt: now, author: { isPrivate: false },
  _count: { likes: 0, reposts: 0 }, _social: { visibility: "public", spoiler: false, language: "pl" },
});
const opts = { now, viewer: "me", following: new Set(["friend"]), tags: new Set(["art"]), interests: new Set(["coding"]) };
const prefs: FeedPreferences = { revision: "none", more: ["cycling"], less: ["gaming"], languages: ["pl"] };

test("creative discovery requires readable public original material, a genuine affinity and no negative choice", () => {
  const ordinary = base("safe", "Sketching the old town #art");
  const rows = [ordinary, base("preferred", "New lane along the canal #cycling"), base("irrelevant", "An unrelated subject!"),
    base("negative", "Pixel drawing workshop #art #gaming"), base("no-body", "#art"),
    base("stuffed", "A rainbow in the sky #art #one #two #three"),
    base("repeat", "New print of the month #art https://site.test/a"),
    base("repeat2", "NEW print of the month! #art https://site.test/b"),
    base("links", "These are my paintings #art https://a.test https://b.test"),
    { ...base("old", "Yesterday's mural on the bridge #art"), createdAt: new Date(+now - 86_400_001) },
    { ...base("quote", "A portrait of the skyline #art"), quotedPostId: "q" },
    { ...base("private", "A small book of drawings #art"), author: { isPrivate: true } },
    { ...base("private-body", "Another city view #art"), _social: { visibility: "friends", spoiler: false } },
    { ...base("secret", "A surprise character design #art"), _social: { visibility: "public", spoiler: true } },
    { ...base("warning", "Unsettling portraits #art"), _social: { visibility: "public", spoiler: false, contentWarning: "Content warning" } },
    { ...base("reply", "Look at this photograph #art"), parentId: "parent" },
    { ...base("thread", "A thread continuation #art"), _social: { visibility: "public", spoiler: false, threadId: "root", threadPosition: 2 } },
    base("friend", "Paintings of the estuary #art"), base("me", "Paintings of the tunnel #art")];
  const plan = discoveryPlan(rows, { ...opts, prefs, signals: prepareRecommendations(rows).signals });
  assert.deepEqual([...plan.candidates.keys()], ["safe", "preferred"]);
  assert.deepEqual([...plan.choices], [["preferred", 1.25], ["negative", -3]]);
  assert.ok(acceptsDiscoveryLanguage({ ...ordinary, _social: { ...ordinary._social, language: undefined } }, prefs));
  assert.ok(!acceptsDiscoveryLanguage({ ...ordinary, _social: { ...ordinary._social, language: "fr" } }, prefs));
  assert.ok(acceptsDiscoveryLanguage({ ...ordinary, _social: { ...ordinary._social, language: "fr", visibility: "friends" } }, prefs));
});

test("discovery guardrails preserve the top four, page membership, freshness, and nonparticipating authors", () => {
  const rows = Array.from({ length: 20 }, (_, i) => base(String(i)));
  const candidates = new Map(rows.map(row => [row.id, row.authorId]));
  const small = new Set(["9", "19"]);
  const alternate = surfaceSmallCreators(rows, candidates, small);
  assert.deepEqual(alternate.slice(0, 4), rows.slice(0, 4));
  assert.deepEqual([alternate[4]!.id, alternate[14]!.id], ["9", "19"]);
  assert.deepEqual(new Set(alternate), new Set(rows));
  assert.deepEqual(surfaceSmallCreators(rows, candidates, small), alternate);
  assert.equal(rows[4]!.id, "4");
  rows[9]!.createdAt = new Date(+now - 6 * 3_600_000 - 1);
  assert.equal(surfaceSmallCreators(rows, candidates, small)[4]!.id, "4");
  assert.deepEqual(surfaceSmallCreators(rows, candidates, new Set()), rows);
});

test("synthetic scorecard: give relevant eligible small creators exposure without duplicating authors or lowering relevance", (t) => {
  const rows = Array.from({length: 20}, (_, i) => ({...base(String(i)), authorId: i < 10 ? "regular-" + i % 4 : "creator-" + i,
    content: "Watercolour study number " + i + " #art", createdAt: new Date(+now - i * 60_000)}));
  const candidates = discoveryPlan(rows, { ...opts, signals: prepareRecommendations(rows).signals }).candidates;
  const small = new Set(["creator-11", "creator-19"]);
  const result = surfaceSmallCreators(rows, candidates, small);
  const score = (page: typeof rows) => ({
    smallCreatorsAt10: new Set(page.slice(0, 10).filter(p => small.has(p.authorId)).map(p => p.authorId)).size,
    uniqueAuthorsAt10: new Set(page.slice(0, 10).map(p => p.authorId)).size,
    relevantAt10: page.slice(0, 10).filter(p => candidates.has(p.id)).length,
    oldestAt10Minutes: Math.max(...page.slice(0, 10).map(p => (+now - +p.createdAt) / 60_000)),
  });
  const before = score(rows), after = score(result);
  assert.deepEqual(before, { smallCreatorsAt10: 0, uniqueAuthorsAt10: 4, relevantAt10: 10, oldestAt10Minutes: 9 });
  assert.deepEqual(after, { smallCreatorsAt10: 1, uniqueAuthorsAt10: 5, relevantAt10: 10, oldestAt10Minutes: 11 });
  t.diagnostic(JSON.stringify({ before, after }));
});
