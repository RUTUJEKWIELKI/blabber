import assert from "node:assert/strict";
import { test } from "node:test";

import { violatesContentPolicy } from "@blabber/auth/content-policy";

import { protectedProcedure, router } from "../index";
import { assertAllowedContent, redactRestrictedContent } from "../lib/content-policy";
import { isPostVisible } from "../lib/post-visibility";
import { initRealtimeRedis, publish, subscribe } from "../lib/realtime";
import { adminRouter } from "./admin";
import { chatRouter } from "./chat";
import { postRouter } from "./post";
import { socialRouter } from "./social";
import { userRouter } from "./user";

const denied = "https://cdn.pornhub.com/media/fixture";
const blocked = { code: "BAD_REQUEST", message: "error.contentPolicy" };
const session = {
  user: { username: "fixture_user", id: "moderation-policy-test" },
  session: { id: "session-mod", createdAt: new Date() },
};
const db = { user: { username: "fixture_user", findUnique: async () => ({ id: session.user.id, suspendedUntil: null }) } };
const api = router({
  post: postRouter, user: userRouter, chat: chatRouter, social: socialRouter, admin: adminRouter,
  legacy: protectedProcedure.query(() => ({ profile: { bio: denied }, reply: { content: denied } })),
});
const caller = api.createCaller({ session, db } as never);

test("local policy checks destinations, narrow promotions and normalized Unicode, not broad topics", () => {
  for (const value of [
    denied, "XVidEos.com/watch", "www.xnxx%2Ecom", "porn\u200bhub。com",
    "Ｗａｔｃｈ free porn videos", "Pobierz darmowe filmy porno",
    "Pornovideos herunterladen", "Ver vídeos porno gratis",
    "Regarder des films porno gratuits", "Дивитися порно відео",
  ]) assert.equal(violatesContentPolicy(value), true);
  for (const value of [
    "Let's discuss sexual health", "Reporting pornography is important",
    "Photography, anatomy, art", "https://notpornhub.com/", "https://pornhub.com.example.test",
    "https://www.example.org/docs", "A film about consent", null, undefined,
  ]) assert.equal(violatesContentPolicy(value), false);
});

test("tRPC checks nested content before creating posts, articles, profiles or DMs", async () => {
  for (const operation of [
    () => caller.post.create({ content: "[NSFW] example", meta: { visibility: "public" } }),
    () => caller.post.create({ content: "sample", scheduledAt: "2099-01-01T10:00:00Z", meta: { visibility: "public", contentWarning: "18+" } }),
    () => caller.post.update({ id: "post", content: "[NSFW] example" }),
    () => caller.social.createThread({ text: "example", contentWarning: "NSFW", visibility: "public" }),
    () => caller.social.createArticle({ title: "NSFW: example", content: "sample", visibility: "public" }),
    () => caller.post.create({ content: denied, meta: { visibility: "public" } }),
    () => caller.post.create({ content: "Poll", pollOptions: ["yes", denied], meta: { visibility: "public" } }),
    () => caller.post.create({ content: "Photo", linkImage: denied, meta: { visibility: "public" } }),
    () => caller.social.createThread({ text: denied, visibility: "public" }),
    () => caller.social.createStory2({ elements: [{ type: "question", prompt: denied }] }),
    () => caller.social.createArticle({ title: "Test", content: "body", gallery: [denied], visibility: "public" }),
    () => caller.user.updateProfile({ name: "Test", username: "test", bio: denied }),
    () => caller.user.updateProfile({ name: "Test", username: "test", profileLinks: [{ label: "site", url: denied }] }),
    () => caller.chat.sendMessage({ conversationId: "dm", mediaUrl: denied }),
    () => caller.chat.sendMessage({ conversationId: "dm", poll: { question: denied, options: ["a", "b"] } }),
    () => caller.chat.editMessage({ messageId: "message", content: denied }),
  ]) await assert.rejects(operation, blocked);
  const anonymous = api.createCaller({ session: null, db } as never);
  await assert.rejects(anonymous.post.create({ content: denied }), { code: "UNAUTHORIZED" });
});

test("legacy surfaces and SSE redact without mutating evidence or exposing restricted posts", async () => {
  assert.deepEqual(await caller.legacy(), { profile: { bio: "" }, reply: { content: "" } });
  assert.equal(isPostVisible({ content: denied }), false);
  assert.equal(isPostVisible({ deletedAt: null, imageUrl: denied }), false);
  assert.doesNotThrow(() => assertAllowedContent({ details: denied, words: [denied], password: denied }));
  assert.throws(() => assertAllowedContent({ elements: [{ value: { text: denied } }] }), blocked);
  const input = { content: "hello", replyTo: { content: denied }, createdAt: new Date() };
  const clean = redactRestrictedContent(input);
  assert.equal(clean.replyTo.content, "");
  assert.equal(clean.createdAt, input.createdAt);
  assert.equal(input.replyTo.content, denied);
  initRealtimeRedis({});
  const received: unknown[] = [];
  const unsubscribe = subscribe("viewer", (event) => received.push(event.message));
  try {
    publish(["viewer"], { type: "message", message: input });
    assert.deepEqual(received, [undefined]); // Chat SSE contains no body at all.
  } finally { unsubscribe(); }
});

test("reports accept evidence and moderator deletion honors cascade without recreating evidence", async () => {
  const events: unknown[] = [];
  const empty = { findMany: async () => [] };
  const reportDb = {
    ...db,
    post: {
      findUnique: async () => ({ id: "post", deletedAt: null, moderation: null }),
      findMany: async () => [{
        id: "post", authorId: "author", parentId: null, quotedPostId: null, content: "evidence",
        imageUrl: null, imageAlt: null, linkUrl: null, linkTitle: null, linkDescription: null,
        linkImage: null, scheduledAt: null, deletedAt: null, moderation: null,
        author: { isPrivate: false, suspendedUntil: null },
      }],
      delete: async () => { events.push("deleted"); },
    },
    postMetaSocial: { findMany: async () => [{ postId: "post", authorId: "author", visibility: "public" }] },
    mutedUser: empty, blockedUser: empty, hiddenPost: empty, follow: empty,
    accountState: empty, accountDeletion: empty, friendship: empty, friendListMember: empty,
    report: {
      upsert: async () => { events.push("reported"); },
      findUnique: async () => ({ id: "report", postId: "post", post: { authorId: "author" } }),
    },
    adminAuditLog: { create: async (args: unknown) => { events.push(args); } },
  };
  const reporter = api.createCaller({ session, db: reportDb } as never);
  await reporter.post.report({ id: "post", reason: "explicit_sexual_content", details: denied });
  const action = { decision: "action", enforcement: "delete_post", reportId: "report", note: denied } as const;
  await assert.rejects(reporter.admin.reviewReport(action), { code: "FORBIDDEN" });
  assert.deepEqual(events, ["reported"]);
  const moderator = api.createCaller({
    session, db: { ...reportDb, user: { username: "fixture_user", findUnique: async () => ({ id: "mod", role: "moderator", twoFactorEnabled: true }) } },
  } as never);
  assert.deepEqual(await moderator.admin.reviewReport(action), { status: "actioned", action: "post_deleted" });
  assert.deepEqual(events, ["reported", "deleted", {
    data: {
      actorId: "mod",
      action: "report.review",
      targetType: "report",
      targetId: "report",
      details: { status: "actioned", action: "post_deleted", postId: "post" },
    },
  }]);
});

test("public announcements exclude legacy restricted content even without a session", async () => {
  const clean = { id: "one", title: "Test", body: "safe", level: "info", createdAt: new Date() };
  const ctx = {
    session: null,
    db: { announcement: { findMany: async () => [clean, { ...clean, id: "two", body: denied }] } },
  };
  const result = await api.createCaller(ctx as never).admin.listActiveAnnouncements();
  assert.deepEqual(result, [{ ...clean, createdAt: clean.createdAt.toISOString() }]);
});
