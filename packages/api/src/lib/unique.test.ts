import assert from "node:assert/strict";
import { test } from "node:test";

import {
  answerSimilarity,
  canAsk,
  capsuleDTO,
  conversationStarters,
  isQuietActive,
  matchScoreV2,
  minuteInQuietWindow,
  normalizeSkills,
  quietLimitExceeded,
  rankSimilarAnswers,
  rateLimitExceeded,
  slugifyCustomInterest,
  splitInterestSelection,
  tokenizeAnswer,
  DEFAULT_QUIET_PREFS,
  type CapsuleRow,
} from "./unique";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/unique.test.ts

test("tokenizeAnswer strips diacritics, stopwords and short words", () => {
  assert.deepEqual(tokenizeAnswer("Lubię góry i las, bo cisza!"), [
    "lubie",
    "gory",
    "las",
    "cisza",
  ]);
  assert.deepEqual(tokenizeAnswer("The mountains and the forest"), ["mountains", "forest"]);
});

test("answerSimilarity: identical answers score 100, disjoint score 0", () => {
  assert.equal(answerSimilarity("góry las cisza", "góry las cisza").score, 100);
  const disjoint = answerSimilarity("góry las cisza", "morze plaża słońce");
  assert.equal(disjoint.score, 0);
  assert.deepEqual(disjoint.sharedTokens, []);
});

test("answerSimilarity: partial overlap scores between, with shared tokens", () => {
  const result = answerSimilarity(
    "najbardziej lubię góry i długie wędrówki po lesie",
    "góry i wędrówki to moje ulubione weekendy",
  );
  assert.ok(result.score > 0 && result.score < 100);
  assert.ok(result.sharedTokens.includes("gory"));
  assert.ok(result.sharedTokens.includes("wedrowki"));
});

test("rankSimilarAnswers sorts by score and drops zero overlap", () => {
  const ranked = rankSimilarAnswers("kawa rano i książka", [
    { userId: "a", content: "herbata wieczorem i film" },
    { userId: "b", content: "kawa i książka o poranku" },
    { userId: "c", content: "kawa rano książka cisza" },
  ]);
  assert.deepEqual(
    ranked.map((r) => r.userId),
    ["c", "b"],
  );
});

test("splitInterestSelection separates base, extended and invalid slugs", () => {
  const split = splitInterestSelection(["music", "hiking", "nope", "music", " Chess "]);
  assert.deepEqual(split.base, ["music"]);
  assert.deepEqual(split.extra, ["hiking", "chess"]);
  assert.deepEqual(split.invalid, ["nope"]);
});

test("slugifyCustomInterest normalizes Polish labels for matching", () => {
  assert.equal(slugifyCustomInterest("  Fotografia Analogowa! "), "fotografia-analogowa");
  assert.equal(slugifyCustomInterest("Łowiectwo"), "lowiectwo");
  assert.equal(slugifyCustomInterest("fotografia analogowa"), "fotografia-analogowa");
});

test("conversationStarters are deterministic and capped", () => {
  const a = conversationStarters(["music", "hiking", "chess", "film"], ["origami"], 3);
  const b = conversationStarters(["music", "hiking", "chess", "film"], ["origami"], 3);
  assert.deepEqual(a, b);
  assert.equal(a.length, 3);
  assert.equal(a[0]?.slug, "music");
  assert.deepEqual(conversationStarters([], ["origami"]), [
    { key: conversationStarters([], ["origami"])[0]!.key, label: "origami" },
  ]);
});

test("matchScoreV2 rewards coverage and custom overlap, capped at 100", () => {
  assert.equal(
    matchScoreV2({ mySlugCount: 4, theirSlugCount: 4, sharedSlugCount: 4, sharedCustomCount: 3 }),
    100,
  );
  assert.equal(
    matchScoreV2({ mySlugCount: 4, theirSlugCount: 4, sharedSlugCount: 0, sharedCustomCount: 0 }),
    0,
  );
  const partial = matchScoreV2({
    mySlugCount: 4,
    theirSlugCount: 8,
    sharedSlugCount: 2,
    sharedCustomCount: 1,
  });
  assert.ok(partial > 0 && partial < 100);
});

const capsule: CapsuleRow = {
  id: "cap1",
  authorId: "author",
  title: "Do mnie za rok",
  body: "sekretna treść",
  mediaUrls: ["https://example.com/a.jpg"],
  audioUrl: "https://example.com/a.webm",
  opensAt: "2027-01-01T00:00:00.000Z",
  openedAt: null,
  createdAt: "2026-12-15T00:00:00.000Z",
};

test("sealed capsule hides content from author, recipient and strangers", () => {
  const before = new Date("2026-12-20T00:00:00.000Z");
  for (const viewer of ["author", "friend", "stranger"]) {
    const dto = capsuleDTO(capsule, viewer, ["friend"], before);
    assert.equal(dto.isOpen, false);
    assert.equal(dto.body, null);
    assert.deepEqual(dto.mediaUrls, []);
    assert.equal(dto.audioUrl, null);
    assert.equal(dto.title, "Do mnie za rok");
  }
});

test("open capsule reveals content only to author and recipients", () => {
  const after = new Date("2027-01-02T00:00:00.000Z");
  assert.equal(capsuleDTO(capsule, "author", ["friend"], after).body, "sekretna treść");
  assert.equal(capsuleDTO(capsule, "friend", ["friend"], after).body, "sekretna treść");
  const stranger = capsuleDTO(capsule, "stranger", ["friend"], after);
  assert.equal(stranger.body, null);
  assert.deepEqual(stranger.mediaUrls, []);
});

test("quiet schedule window handles overnight wrap and boundaries", () => {
  // 22:00–07:00
  assert.equal(minuteInQuietWindow(23 * 60, 22 * 60, 7 * 60), true);
  assert.equal(minuteInQuietWindow(3 * 60, 22 * 60, 7 * 60), true);
  assert.equal(minuteInQuietWindow(12 * 60, 22 * 60, 7 * 60), false);
  assert.equal(minuteInQuietWindow(22 * 60, 22 * 60, 7 * 60), true); // start inclusive
  assert.equal(minuteInQuietWindow(7 * 60, 22 * 60, 7 * 60), false); // end exclusive
  // plain daytime window
  assert.equal(minuteInQuietWindow(10 * 60, 9 * 60, 17 * 60), true);
  assert.equal(minuteInQuietWindow(18 * 60, 9 * 60, 17 * 60), false);
  // no schedule
  assert.equal(minuteInQuietWindow(10 * 60, null, null), false);
});

test("isQuietActive: manual toggle or schedule", () => {
  const noon = new Date(2026, 11, 15, 12, 0);
  assert.equal(isQuietActive({ ...DEFAULT_QUIET_PREFS, quietEnabled: true }, noon), true);
  assert.equal(isQuietActive(DEFAULT_QUIET_PREFS, noon), false);
  assert.equal(
    isQuietActive(
      { ...DEFAULT_QUIET_PREFS, quietStartMin: 9 * 60, quietEndMin: 17 * 60 },
      noon,
    ),
    true,
  );
});

test("quietLimitExceeded only with a configured limit", () => {
  assert.equal(quietLimitExceeded({ quietDailyLimitMin: 30 }, 31), true);
  assert.equal(quietLimitExceeded({ quietDailyLimitMin: 30 }, 29), false);
  assert.equal(quietLimitExceeded({ quietDailyLimitMin: null }, 9999), false);
});

const askBase = {
  isSelf: false,
  blockedEitherWay: false,
  who: "everyone" as const,
  allowAnonymous: true,
  anonymous: false,
  askerFollowsRecipient: false,
  recipientFollowsAsker: false,
};

test("canAsk enforces who-may-ask settings", () => {
  assert.deepEqual(canAsk(askBase), { ok: true });
  assert.deepEqual(canAsk({ ...askBase, who: "nobody" }), { ok: false, reason: "nobody" });
  assert.deepEqual(canAsk({ ...askBase, who: "following" }), {
    ok: false,
    reason: "following",
  });
  assert.deepEqual(
    canAsk({ ...askBase, who: "following", askerFollowsRecipient: true }),
    { ok: true },
  );
  assert.deepEqual(
    canAsk({ ...askBase, who: "friends", askerFollowsRecipient: true }),
    { ok: false, reason: "friends" },
  );
  assert.deepEqual(
    canAsk({
      ...askBase,
      who: "friends",
      askerFollowsRecipient: true,
      recipientFollowsAsker: true,
    }),
    { ok: true },
  );
});

test("canAsk refuses self, blocks and disabled anonymity", () => {
  assert.deepEqual(canAsk({ ...askBase, isSelf: true }), { ok: false, reason: "self" });
  assert.deepEqual(canAsk({ ...askBase, blockedEitherWay: true }), {
    ok: false,
    reason: "blocked",
  });
  assert.deepEqual(
    canAsk({ ...askBase, anonymous: true, allowAnonymous: false }),
    { ok: false, reason: "anonymous-off" },
  );
});

test("rateLimitExceeded counts only the sliding window", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");
  const stamps = [
    "2026-12-15T11:30:00.000Z",
    "2026-12-15T11:45:00.000Z",
    "2026-12-15T09:00:00.000Z",
  ];
  assert.equal(rateLimitExceeded(stamps, now, 2, 60 * 60_000), true);
  assert.equal(rateLimitExceeded(stamps, now, 3, 60 * 60_000), false);
});

test("normalizeSkills trims, dedupes case-insensitively and caps", () => {
  assert.deepEqual(normalizeSkills([" React ", "react", "UI  design", ""]), [
    "React",
    "UI design",
  ]);
});

test("capsule private media leaves only as a resolved presigned URL", () => {
  const key = "private/uploads/author/123e4567-e89b-12d3-a456-426614174000.webm";
  const legacy = {
    ...capsule,
    mediaUrls: [`https://files.example.com/assets/${key.replace("webm", "png")}`],
    audioUrl: key,
  };
  const after = new Date("2027-01-02T00:00:00.000Z");
  // Without a resolved URL the private value is dropped, never leaked.
  const unresolved = capsuleDTO(legacy, "author", ["friend"], after);
  assert.equal(unresolved.audioUrl, null);
  assert.deepEqual(unresolved.mediaUrls, []);
  const resolved = capsuleDTO(
    legacy,
    "friend",
    ["friend"],
    after,
    new Map([
      [key, "https://files.example.com/signed-audio"],
      [key.replace("webm", "png"), "https://files.example.com/signed-image"],
    ]),
  );
  assert.equal(resolved.audioUrl, "https://files.example.com/signed-audio");
  assert.deepEqual(resolved.mediaUrls, ["https://files.example.com/signed-image"]);
});
