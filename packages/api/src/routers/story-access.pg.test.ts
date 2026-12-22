import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { buildPublicUrl, readS3Config } from "../lib/s3";
import { extrasRouter } from "./extras";
import { socialRouter } from "./social";

test("story audience and account boundaries survive every public surface", {
  skip: process.env.RUN_CHAT_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const author = randomUUID(), friend = randomUUID(), other = randomUUID();
  const ids = [author, friend, other];
  const ctx = (id: string) => ({ db, session: { user: { username: "fixture_user", id } } } as never);
  const api = (id: string) => socialRouter.createCaller(ctx(id));
  const old = (id: string) => extrasRouter.createCaller(ctx(id));
  const storyIds: string[] = [];
  t.after(async () => {
    try {
      await db.storyInteraction.deleteMany({ where: { storyId: { in: storyIds } } });
      await db.storyMeta.deleteMany({ where: { storyId: { in: storyIds } } });
      await db.storyHighlight.deleteMany({ where: { ownerId: author } });
      await db.friendship.deleteMany({ where: { userAId: { in: ids }, userBId: { in: ids } } });
      await db.accountState.deleteMany({ where: { userId: author } });
      await db.accountDeletion.deleteMany({ where: { userId: author } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: ids.map(id => ({
    id, name: "Synthetic", email: id + "@example.test", username: "s" + id.replaceAll("-", "").slice(0, 15),
  })) });
  const subscribe = (id: string) => db.follow.create({ data: { followerId: id, followingId: author } });
  await subscribe(friend); await subscribe(other);
  const { story } = await api(author).createStory2({
    text: "Our story", audience: "custom", customAudienceIds: [friend], mediaUrl: "https://example.test/portrait.jpg",
    elements: [{ id: "q", type: "question", prompt: "Your idea?" }, { id: "p", type: "poll", question: "Which?", options: ["A", "B"] }],
  });
  storyIds.push(story.id);
  const mine = { storyId: story.id };
  const inFeed = (items: Array<{ stories: Array<{ id: string }> }>, id = story.id) => items.some(group => group.stories.some(row => row.id === id));
  await t.test("both feeds, receipts and interactions honor a custom audience", async () => {
    assert.equal(inFeed((await old(other).listStories()).items), false);
    assert.equal(inFeed((await api(other).listStories2()).items), false);
    await assert.rejects(old(other).viewStory(mine), { code: "NOT_FOUND" });
    await assert.rejects(api(other).interactStory({ ...mine, kind: "question", elementId: "q", value: "Hello" }), { code: "NOT_FOUND" });
    assert.equal(await db.storyView.count({ where: { storyId: story.id } }), 0);
    assert.equal(inFeed((await old(friend).listStories()).items), true);
    assert.equal(inFeed((await api(friend).listStories2()).items), true);
    await old(friend).viewStory(mine);
    assert.equal(await db.storyView.count({ where: { storyId: story.id } }), 1);
  });
  await t.test("only the author marking someone close grants close-friend story access", async () => {
    const [userAId, userBId] = [author, friend].sort() as [string, string];
    const friendship = await db.friendship.create({ data: {
      userAId, userBId, requestedById: author, status: "accepted",
      closeByA: userAId === author, closeByB: userBId === author,
    } });
    const close = await api(author).createStory2({ text: "Close only", audience: "closeFriends" });
    storyIds.push(close.story.id);
    assert.equal(inFeed((await api(friend).listStories2()).items, close.story.id), true);
    assert.equal(inFeed((await old(friend).listStories()).items, close.story.id), true);
    await db.friendship.update({ where: { id: friendship.id },
      data: { closeByA: userAId !== author, closeByB: userBId !== author } });
    assert.equal(inFeed((await api(friend).listStories2()).items, close.story.id), false);
    await assert.rejects(old(friend).viewStory({ storyId: close.story.id }), { code: "NOT_FOUND" });
  });
  await t.test("question acknowledgements never enumerate other replies, while polls return actual vote counts", async () => {
    await api(author).setStoryAudience({ ...mine, audience: "everyone" });
    const answer = (id: string, value: string) => api(id).interactStory({ ...mine, kind: "question", elementId: "q", value });
    await answer(friend, "Private draft");
    const ack = await answer(other, "My draft");
    assert.deepEqual(ack, { value: "My draft", correct: null, counts: {}, total: 0 });
    const owner = await api(author).storyInteractions(mine);
    assert.equal(owner.items.length, 2);
    const vote = (id: string) => api(id).interactStory({ ...mine, kind: "poll", elementId: "p", value: "1" });
    await vote(friend);
    assert.deepEqual(await vote(other), { value: "1", correct: null, counts: { 1: 2 }, total: 2 });
    assert.deepEqual((await api(friend).storyInteractions(mine)).aggregates, { "poll:p": { counts: { 1: 2 }, total: 2 } });
  });
  await t.test("highlights preserve allowed expired stories but never return a restricted cover or bypass private accounts", async () => {
    const attach = () => api(author).createHighlight({ ...mine, title: "Collection", coverUrl: story.mediaUrl });
    const [{ id }, retry] = await Promise.all([attach(), attach()]);
    assert.equal(retry.id, id);
    assert.equal(await db.storyHighlight.count({ where: { ownerId: author } }), 1);
    const { story: sibling } = await api(author).createStory2({ text: "Sibling" });
    storyIds.push(sibling.id);
    await api(author).addStoryToHighlight({ storyId: sibling.id, highlightId: id });
    await api(author).setStoryAudience({ ...mine, audience: "custom", customAudienceIds: [friend] });
    await db.story.update({ where: { id: story.id }, data: { expiresAt: new Date(0) } });
    const highlights = (id: string) => api(id).listHighlights({ userId: author });
    const otherResult = (await highlights(other)).items;
    assert.equal(otherResult.length, 1);
    assert.equal(otherResult[0]!.coverUrl, null);
    assert.deepEqual(otherResult[0]!.stories.map((s: { id: string }) => s.id), [sibling.id]);
    assert.equal((await highlights(friend)).items[0]!.coverUrl, story.mediaUrl);
    assert.equal((await api(author).listHighlights({ userId: author, previewAsOther: true })).items[0]!.coverUrl, null);
    await assert.rejects(old(friend).viewStory(mine), { code: "NOT_FOUND" });
    await assert.rejects(api(friend).storyInteractions(mine), { code: "NOT_FOUND" });
    assert.equal((await api(author).storyInteractions(mine)).isOwner, true);
    await api(author).archiveStory({ ...mine, archived: true });
    assert.equal((await highlights(friend)).items[0]!.coverUrl, null);
    await db.user.update({ where: { id: author }, data: { isPrivate: true } });
    await db.follow.delete({ where: { followerId_followingId: { followerId: other, followingId: author } } });
    assert.deepEqual((await highlights(other)).items, []);
    assert.deepEqual((await api(author).listHighlights({ userId: author, previewAsOther: true })).items, []);
  });
  await t.test("explicit co-author invitations require current account access, then accepted invitations show in the tray", async () => {
    const { story: invited } = await api(author).createStory2({ text: "A collaboration", coAuthorIds: [other], audience: "custom", customAudienceIds: [friend] });
    storyIds.push(invited.id);
    assert.deepEqual((await api(other).coAuthorInvites()).items, []);
    await assert.rejects(api(other).respondCoAuthor({ storyId: invited.id, accept: true }), { code: "NOT_FOUND" });
    await subscribe(other);
    assert.equal((await api(other).coAuthorInvites()).items[0]?.story.id, invited.id);
    await api(other).respondCoAuthor({ storyId: invited.id, accept: true });
    assert.equal(inFeed((await api(other).listStories2()).items, invited.id), true);
    await db.blockedUser.create({ data: { blockerId: other, blockedId: author } });
    assert.equal(inFeed((await api(other).listStories2()).items, invited.id), false);
    await assert.rejects(old(other).viewStory({ storyId: invited.id }), { code: "NOT_FOUND" });
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: other, blockedId: author } } });
    await db.blockedUser.create({ data: { blockerId: author, blockedId: other } });
    assert.equal(inFeed((await old(other).listStories()).items, invited.id), false);
    await db.blockedUser.delete({ where: { blockerId_blockedId: { blockerId: author, blockedId: other } } });
  });
  await t.test("only the owner can delete a story and delete all private responses atomically", async () => {
    const key = `uploads/${author}/${randomUUID()}.jpg`;
    const { story: draft } = await api(author).createStory2({
      text: "Short lived", mediaUrl: buildPublicUrl(readS3Config(), key),
      elements: [{ id: "q", type: "question", prompt: "Ideas?" }],
    });
    storyIds.push(draft.id);
    const input = { storyId: draft.id };
    const dedupeKey = `s3-delete:${key}:story:${draft.id}`;
    try {
      await api(friend).interactStory({ ...input, elementId: "q", kind: "question", value: "Only for the author" });
      await old(friend).viewStory(input);
      await assert.rejects(old(friend).deleteStory(input), { code: "FORBIDDEN" });
      assert.equal(await db.storyInteraction.count({ where: input }), 1);
      await old(author).deleteStory(input);
      assert.equal(await db.storyView.count({ where: input }), 0);
      assert.equal(await db.storyInteraction.count({ where: input }), 0);
      assert.equal(await db.storyMeta.count({ where: input }), 0);
      assert.equal(await db.job.count({ where: { dedupeKey } }), 1);
      await assert.rejects(old(author).deleteStory(input), { code: "NOT_FOUND" });
    } finally { await db.job.deleteMany({ where: { dedupeKey } }); }
  });
  await t.test("a confirmed legacy story remains visible only while its author is eligible", async () => {
    const legacy = await old(author).createStory({ text: "Legacy" });
    storyIds.push(legacy.id);
    assert.equal(inFeed((await api(friend).listStories2()).items, legacy.id), true);
    assert.equal(inFeed((await old(friend).listStories()).items, legacy.id), true);
    await db.accountState.create({ data: { userId: author, deactivatedAt: new Date() } });
    await assert.rejects(old(friend).viewStory({ storyId: legacy.id }), { code: "NOT_FOUND" });
    await db.accountState.delete({ where: { userId: author } });
    await db.accountDeletion.create({ data: { userId: author, deleteAfter: new Date(Date.now() + 86400000) } });
    await assert.rejects(old(friend).viewStory({ storyId: legacy.id }), { code: "NOT_FOUND" });
    await db.accountDeletion.deleteMany({ where: { userId: author } });
    await db.user.update({ where: { id: author }, data: { suspendedUntil: new Date(Date.now() + 86400000) } });
    assert.equal(inFeed((await old(friend).listStories()).items, legacy.id), false);
  });
});
