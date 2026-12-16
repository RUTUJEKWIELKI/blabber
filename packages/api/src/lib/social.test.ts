import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canViewPost,
  canViewStory,
  daysUntilAnniversary,
  domainTxtValue,
  filterPostsByVisibility,
  friendshipPair,
  friendshipYears,
  isMissingTableError,
  isPrivateIp,
  libreTranslateConfigured,
  normalizeDomain,
  policyAllows,
  readingTimeMinutes,
  renderMarkdownLite,
  splitThread,
  upcomingBirthdays,
  validateStoryElements,
  verifyDomainToken,
  wordDiff,
} from "./social";

const sets = {
  friendAuthorIds: new Set(["friend"]),
  closeFriendAuthorIds: new Set(["close"]),
  memberListIds: new Set(["list-1"]),
};

test("post visibility: public, friends, close friends, list, only me", () => {
  const base = { viewerId: "me", ...sets };
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: null }), false);
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: "public" }), true);
  assert.equal(canViewPost({ ...base, authorId: "friend", visibility: "friends" }), true);
  assert.equal(canViewPost({ ...base, authorId: "stranger", visibility: "friends" }), false);
  assert.equal(canViewPost({ ...base, authorId: "close", visibility: "closeFriends" }), true);
  assert.equal(canViewPost({ ...base, authorId: "friend", visibility: "closeFriends" }), false);
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: "list", friendsListId: "list-1" }), true);
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: "list", friendsListId: "list-2" }), false);
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: "onlyMe" }), false);
  // Author always sees their own post, whatever the visibility.
  assert.equal(canViewPost({ ...base, authorId: "me", visibility: "onlyMe" }), true);
  // Unknown future values fail closed.
  assert.equal(canViewPost({ ...base, authorId: "anyone", visibility: "secret-circle" }), false);
});

test("story audience: everyone, close friends, custom, co-author", () => {
  const base = { viewerId: "me", closeFriendAuthorIds: sets.closeFriendAuthorIds };
  assert.equal(canViewStory({ ...base, authorId: "anyone", audience: null }), true);
  assert.equal(canViewStory({ ...base, authorId: "close", audience: "closeFriends" }), true);
  assert.equal(canViewStory({ ...base, authorId: "friend", audience: "closeFriends" }), false);
  assert.equal(canViewStory({ ...base, authorId: "anyone", audience: "custom", customAudience: ["me", "x"] }), true);
  assert.equal(canViewStory({ ...base, authorId: "anyone", audience: "custom", customAudience: ["x"] }), false);
  assert.equal(canViewStory({ ...base, authorId: "anyone", audience: "custom", customAudience: "me" }), false);
  assert.equal(
    canViewStory({ ...base, authorId: "anyone", audience: "custom", customAudience: [], coAuthorIds: new Set(["me"]) }),
    true,
  );
});

test("reply/quote policies", () => {
  const base = { viewerId: "me", authorId: "author", viewerFollowsAuthor: false, viewerIsFriend: false };
  assert.equal(policyAllows({ ...base, policy: null }), true);
  assert.equal(policyAllows({ ...base, policy: "everyone" }), true);
  assert.equal(policyAllows({ ...base, policy: "nobody" }), false);
  assert.equal(policyAllows({ ...base, policy: "following" }), false);
  assert.equal(policyAllows({ ...base, policy: "following", viewerFollowsAuthor: true }), true);
  assert.equal(policyAllows({ ...base, policy: "friends", viewerIsFriend: true }), true);
  assert.equal(policyAllows({ ...base, viewerId: "author", policy: "nobody" }), true);
});

test("friendship pair is canonical", () => {
  assert.deepEqual(friendshipPair("b", "a"), { userAId: "a", userBId: "b" });
  assert.deepEqual(friendshipPair("a", "b"), { userAId: "a", userBId: "b" });
});

test("markdown-lite escapes HTML and only emits its own tags", () => {
  const html = renderMarkdownLite('# Title\n\n<script>alert("x")</script> and **bold** *em* `a<b`');
  assert.match(html, /<h3>Title<\/h3>/);
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes("<em>em</em>"));
  assert.ok(html.includes("<code>a&lt;b</code>"));
});

test("markdown-lite links: http(s) only, no attribute breakout", () => {
  const ok = renderMarkdownLite("[site](https://example.com/?a=1&b=2)");
  assert.ok(ok.includes('<a href="https://example.com/?a=1&amp;b=2"'));
  const js = renderMarkdownLite("[click](javascript:alert(1))");
  assert.ok(!js.includes("<a "));
  const breakout = renderMarkdownLite('[x](https://example.com/"onclick="evil)');
  assert.ok(!breakout.includes('onclick="evil"'));
});

test("markdown-lite lists, quote and code block", () => {
  const html = renderMarkdownLite("- one\n- two\n\n> wise words\n\n```\nif (a < b) {}\n```");
  assert.ok(html.includes("<ul><li>one</li><li>two</li></ul>"));
  assert.ok(html.includes("<blockquote><p>wise words</p></blockquote>"));
  assert.ok(html.includes("<pre><code>if (a &lt; b) {}</code></pre>"));
  const ordered = renderMarkdownLite("1. first\n2. second");
  assert.ok(ordered.includes("<ol><li>first</li><li>second</li></ol>"));
});

test("reading time", () => {
  assert.equal(readingTimeMinutes("hello world"), 1);
  assert.equal(readingTimeMinutes(Array(450).fill("word").join(" ")), 3);
});

test("splitThread respects the limit and prefers sentence breaks", () => {
  assert.deepEqual(splitThread("short"), ["short"]);
  assert.deepEqual(splitThread("   "), []);
  const text = `${"First sentence here. ".repeat(10)}${"Second part follows. ".repeat(10)}`;
  const parts = splitThread(text, 100);
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(part.length <= 100, `part too long: ${part.length}`);
  assert.equal(parts.join(" ").replace(/\s+/g, " "), text.trim().replace(/\s+/g, " "));
  const longWord = splitThread("x".repeat(650), 280);
  assert.deepEqual(longWord.map((p) => p.length), [280, 280, 90]);
});

test("wordDiff marks added and removed words", () => {
  assert.deepEqual(wordDiff("the quick fox", "the quick red fox"), [
    { type: "same", text: "the quick" },
    { type: "add", text: "red" },
    { type: "same", text: "fox" },
  ]);
  assert.deepEqual(wordDiff("a b c", "a c"), [
    { type: "same", text: "a" },
    { type: "remove", text: "b" },
    { type: "same", text: "c" },
  ]);
  assert.deepEqual(wordDiff("", "new"), [{ type: "add", text: "new" }]);
  assert.deepEqual(wordDiff("same", "same"), [{ type: "same", text: "same" }]);
});

test("upcomingBirthdays only lists opted-in users, soonest first", () => {
  const now = new Date(2026, 11, 14); // 14 Dec 2026
  const rows = upcomingBirthdays(
    [
      { id: "a", birthdayDay: 20, birthdayMonth: 12, showBirthday: true },
      { id: "b", birthdayDay: 5, birthdayMonth: 1, showBirthday: true },
      { id: "c", birthdayDay: 15, birthdayMonth: 12, showBirthday: false },
      { id: "d", birthdayDay: 1, birthdayMonth: 6, showBirthday: true },
      { id: "e", birthdayDay: null, birthdayMonth: null, showBirthday: true },
    ],
    now,
    30,
  );
  assert.deepEqual(rows.map((r) => [r.userId, r.daysUntil]), [["a", 6], ["b", 22]]);
});

test("friendship anniversaries", () => {
  const since = new Date(2024, 11, 20);
  assert.equal(friendshipYears(since, new Date(2026, 11, 14)), 1);
  assert.equal(friendshipYears(since, new Date(2026, 11, 20)), 2);
  assert.equal(daysUntilAnniversary(since, new Date(2026, 11, 14)), 6);
  assert.equal(daysUntilAnniversary(since, new Date(2026, 11, 20)), 0);
});

test("validateStoryElements normalizes and drops junk", () => {
  const elements = validateStoryElements([
    { id: "t1", type: "text", text: "  hello  ", x: 150, y: -5, size: 999 },
    { id: "p1", type: "poll", question: "Tea?", options: ["yes", "no", ""] },
    { id: "q1", type: "quiz", question: "2+2?", options: ["3", "4"], correctIndex: 9 },
    { id: "d1", type: "drawing", color: "red;evil", points: [[0, 0], [50, 50], ["x", 1]] },
    { id: "c1", type: "countdown", label: "Launch", endsAt: "2027-01-01T00:00:00Z" },
    { id: "bad", type: "poll", question: "One option", options: ["only"] },
    { id: "bad2", type: "iframe", src: "https://evil.example" },
    "garbage",
  ]);
  assert.equal(elements.length, 5);
  assert.deepEqual(elements[0], { id: "t1", type: "text", text: "hello", x: 100, y: 0, size: 64 });
  assert.equal(elements[1]?.type, "poll");
  const quiz = elements[2];
  assert.equal(quiz?.type === "quiz" ? quiz.correctIndex : -1, 1);
  const drawing = elements[3];
  assert.equal(drawing?.type === "drawing" ? drawing.points.length : -1, 2);
  assert.equal(drawing?.type === "drawing" ? drawing.color : "", "#ffffff");
  assert.deepEqual(validateStoryElements("nope"), []);
  assert.deepEqual(validateStoryElements(null), []);
});

test("domain normalization and SSRF IP guard", () => {
  assert.equal(normalizeDomain("https://Example.COM/path"), "example.com");
  assert.equal(normalizeDomain("sub.example.co.uk"), "sub.example.co.uk");
  assert.equal(normalizeDomain("localhost"), null);
  assert.equal(normalizeDomain("printer.local"), null);
  assert.equal(normalizeDomain("not a domain"), null);
  assert.equal(normalizeDomain("192.168.1.1"), null);
  assert.equal(isPrivateIp("127.0.0.1"), true);
  assert.equal(isPrivateIp("10.0.0.5"), true);
  assert.equal(isPrivateIp("172.16.0.1"), true);
  assert.equal(isPrivateIp("192.168.0.1"), true);
  assert.equal(isPrivateIp("169.254.169.254"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateIp("2606:4700:4700::1111"), false);
});

test("verifyDomainToken: DNS TXT match, metatag match, private IP refused", async () => {
  const token = "abc123";
  const dnsOk = await verifyDomainToken("example.com", token, {
    resolveTxt: async (name) => (name === "example.com" ? [[domainTxtValue(token)]] : []),
    requestHomepage: async () => {
      throw new Error("must not fetch when DNS matches");
    },
  });
  assert.deepEqual(dnsOk, { verified: true, method: "dns" });

  const metaOk = await verifyDomainToken("example.com", token, {
    resolveTxt: async () => [],
    lookupAll: async () => [{ address: "93.184.216.34" }],
    requestHomepage: async () =>
      new Response(`<html><head><meta name="incommon-verify" content="${token}"></head></html>`, { headers: { "content-type": "text/html" } }),
  });
  assert.deepEqual(metaOk, { verified: true, method: "metatag" });

  let fetched = false;
  const privateIp = await verifyDomainToken("example.com", token, {
    resolveTxt: async () => [],
    lookupAll: async () => [{ address: "127.0.0.1" }],
    requestHomepage: async () => {
      fetched = true;
      return new Response("nope", { status: 200 });
    },
  });
  assert.deepEqual(privateIp, { verified: false, method: null });
  assert.equal(fetched, false);
});

test("libreTranslateConfigured follows the env", () => {
  assert.equal(libreTranslateConfigured({}), false);
  assert.equal(libreTranslateConfigured({ LIBRETRANSLATE_URL: "  " }), false);
  assert.equal(libreTranslateConfigured({ LIBRETRANSLATE_URL: "https://lt.example" }), true);
});

test("missing-table detection for the pre-migration fallback", () => {
  assert.equal(isMissingTableError({ code: "P2021", message: "table does not exist" }), true);
  assert.equal(isMissingTableError(new Error('relation "post_meta_social" does not exist')), true);
  assert.equal(isMissingTableError(new Error("connection refused")), false);
  assert.equal(isMissingTableError(null), false);
});

function policyDb(posts: { id: string; authorId: string }[]) {
  const empty = { findMany: async () => [] };
  return {
    mutedUser: empty, blockedUser: empty, hiddenPost: empty, follow: empty,
    accountState: empty, accountDeletion: empty,
    user: { findUnique: async () => ({ mutedWords: [] }) },
    post: { findMany: async () => posts.map((post) => ({
      ...post, author: { isPrivate: false }, content: "Published",
      deletedAt: null, scheduledAt: null, parentId: null, moderation: null,
    })) },
  };
}

test("filterPostsByVisibility drops friends-only posts for strangers", async () => {
  const db = {
    postMetaSocial: {
      findMany: async () => [
        { postId: "p2", authorId: "friend", visibility: "friends" },
        { postId: "p3", authorId: "stranger", visibility: "friends" },
        { postId: "p4", authorId: "stranger", visibility: "onlyMe" },
      ],
    },
    friendship: {
      findMany: async () => [{ userAId: "friend", userBId: "me", closeByA: false, closeByB: false }],
    },
    friendListMember: { findMany: async () => [] },
  };
  const posts = [
    { id: "p1", authorId: "stranger" },
    { id: "p2", authorId: "friend" },
    { id: "p3", authorId: "stranger" },
    { id: "p4", authorId: "stranger" },
  ];
  const visible = await filterPostsByVisibility({ ...policyDb(posts), ...db }, posts, "me");
  assert.deepEqual(visible.map((p) => p.id), ["p2"]);
  assert.equal(visible[0]?._social?.visibility, "friends");
});

test("filterPostsByVisibility grants only the owner access before the migration", async () => {
  const missing = Object.assign(new Error('relation "post_meta_social" does not exist'), { code: "P2021" });
  const db = {
    postMetaSocial: { findMany: async () => { throw missing; } },
    friendship: { findMany: async () => { throw missing; } },
    friendListMember: { findMany: async () => { throw missing; } },
  };
  const posts = [{ id: "p1", authorId: "x" }];
  const context = { ...policyDb(posts), ...db };
  assert.deepEqual(await filterPostsByVisibility(context, posts, "me"), []);
  assert.deepEqual((await filterPostsByVisibility(context, posts, "x")).map((p) => p.id), ["p1"]);
});
