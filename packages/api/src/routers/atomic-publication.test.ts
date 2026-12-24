import assert from "node:assert/strict";
import { test } from "node:test";

import { beta5Router } from "./beta5";
import { postRouter } from "./post";
import { socialRouter } from "./social";
import { uploadRouter } from "./upload";

// Model a commit boundary, not a live PostgreSQL server. The outer client
// deliberately has no create methods. Only completed transactions are visible.
type Row = Record<string, unknown>;
type Write = { data: Row };
function fixture(options: { failAt?: number; closed?: boolean; hidden?: boolean; privateOwner?: boolean } = {}) {
  const posts: Row[] = [];
  const metadata: Row[] = [];
  const events: string[] = [];
  const root = {
    id: "original", authorId: "writer", parentId: null, content: "Topic",
    scheduledAt: null, deletedAt: null, moderation: null,
    author: { isPrivate: false, suspendedUntil: null },
  };
  const rootMeta = {
    postId: root.id, authorId: root.authorId, visibility: options.hidden ? "onlyMe" : "public",
    discussionClosed: options.closed ?? false,
  };
  const empty = { findMany: async () => [] };
  const reads = {
    threadMute: empty, accountState: empty, accountDeletion: empty, hiddenPost: empty, mutedUser: empty, blockedUser: empty,
    friendship: empty, friendListMember: empty, follow: empty, postModeration: empty,
    user: { ...empty, findUnique: async () => ({ mutedWords: [], suspendedUntil: null, isPrivate: options.privateOwner ?? false }) },
    friendList: {
      findFirst: async ({ where }: { where: { ownerId: string; id: string } }) =>
        where.ownerId === "author" && where.id === "mine" ? { id: where.id } : null,
    },
    post: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === "legacy" ? { ...root, authorId: "author", id: where.id, imageUrl: "https://example.test/old.jpg" } : root,
      findMany: async () => [root],
    },
    postMetaSocial: { findMany: async () => [rootMeta] },
    notification: {
      findMany: async () => { events.push("dispatch"); return []; },
      findUnique: async () => ({
        recipientId: "author", actorId: root.authorId, type: "LIKE",
        postId: root.id, post: { parentId: null },
      }),
      update: async () => { events.push("mark read"); },
      createMany: async () => { events.push("notify"); },
    },
  };
  const db = {
    ...reads,
    async $transaction<T>(run: (tx: unknown) => Promise<T>) {
      const staged: Row[] = [];
      const policy: Row[] = [];
      const result = await run({
        ...reads,
        post: {
          ...reads.post,
          create: async ({ data }: Write) => {
            events.push("post");
            const row = {
              ...data, id: "created-" + staged.length, createdAt: new Date(),
              _count: { likes: 0, replies: 0 }, likes: [], bookmarks: [],
            };
            staged.push(row);
            return row;
          },
        },
        postMetaSocial: {
          ...reads.postMetaSocial,
          create: async ({ data }: Write) => {
            events.push("policy");
            if (options.failAt === policy.length + 1) throw new Error("Policy write failed");
            policy.push(data);
            return data;
          },
          upsert: async ({ create }: { create: Row }) => create,
        },
      });
      events.push("commit");
      posts.push(...staged);
      metadata.push(...policy);
      return result;
    },
  };
  const ctx = { db, session: { user: { username: "fixture_user", id: "author" } } } as never;
  return {
    upload: uploadRouter.createCaller(ctx),
    posts, metadata, events, post: postRouter.createCaller(ctx), social: socialRouter.createCaller(ctx),
    quickReply: () => beta5Router.createCaller(ctx).notifQuickReply({ notificationId: "note", text: "Thanks!" }),
  };
}

test("a standalone post commits its audience without a notification lookup", async () => {
  const f = fixture();
  await f.post.create({ content: "No recipients", meta: { visibility: "public" } });
  assert.deepEqual(f.events, ["post", "policy", "commit"]);
});

test("single post and list policy commit before any notification lookup", async () => {
  const f = fixture();
  const meta = { visibility: "list", friendsListId: "mine", quotePolicy: "nobody" } as const;
  const post = await f.post.create({ content: "For my list @alice", meta });
  assert.equal(post.social.visibility, "list");
  assert.deepEqual(f.metadata, [{ postId: post.id, authorId: "author", ...meta }]);
  assert.deepEqual(f.events, ["post", "policy", "commit", "dispatch"]);
});

test("rejects missing or inconsistent audience, unreadable lists and reply overrides before inserting", async () => {
  const f = fixture();
  const content = "Draft";
  await assert.rejects(f.post.create({ content }), { code: "BAD_REQUEST" });
  await assert.rejects(f.post.create({ content, meta: { visibility: "list" } }), { code: "BAD_REQUEST" });
  await assert.rejects(f.post.create({ content, meta: { visibility: "inherit" } }), { code: "BAD_REQUEST" });
  await assert.rejects(f.post.create({ content, parentId: "original", meta: { visibility: "public" } }), { code: "BAD_REQUEST" });
  const foreign = { visibility: "list", friendsListId: "others" } as const;
  await assert.rejects(f.post.create({ content, meta: foreign }), { code: "BAD_REQUEST" });
  await assert.rejects(f.social.createThread({ text: content, ...foreign }), { code: "BAD_REQUEST" });
  await assert.rejects(f.social.createArticle({ title: "Test", content, ...foreign }), { code: "BAD_REQUEST" });
  assert.deepEqual(f.events, []);
});

test("failed audience write rolls back the post, its poll, all thread parts or article and suppresses notification dispatch", async () => {
  const f = fixture({ failAt: 1 });
  const meta = { visibility: "onlyMe" } as const;
  await assert.rejects(f.post.create({ content: "@alice hello", meta, pollOptions: ["yes", "no"] }), /Policy write failed/);
  await assert.rejects(f.social.createArticle({ title: "News", content: "Hello", ...meta }), /Policy write failed/);
  assert.deepEqual(f.events, ["post", "policy", "post", "policy"]);
  assert.deepEqual(f.posts, []);
  const thread = fixture({ failAt: 2 });
  await assert.rejects(thread.social.createThread({ text: "a".repeat(300), ...meta }), /Policy write failed/);
  assert.deepEqual(thread.events, ["post", "policy", "post", "policy"]);
  assert.deepEqual(thread.posts, []);
  assert.deepEqual(thread.metadata, []);
});

test("articles and all thread parts have explicit audiences and their own metadata", async () => {
  const f = fixture();
  const thread = await f.social.createThread({ text: "a".repeat(300), visibility: "closeFriends" });
  assert.equal(thread.posts.length, 2);
  assert.deepEqual(f.metadata.map(m => [m.visibility, m.threadId, m.threadPosition, m.threadTotal]), [
    ["closeFriends", thread.threadId, 1, 2], ["closeFriends", thread.threadId, 2, 2],
  ]);
  const article = await f.social.createArticle({ title: "News", content: "Body", visibility: "friends" });
  assert.equal(article.meta.visibility, "friends");
  assert.equal(article.meta.kind, "article");
});

test("a legacy post never becomes public through a partial metadata edit", async () => {
  const f = fixture();
  const result = await f.social.setPostMeta({ postId: "legacy", spoiler: true });
  assert.equal(result.meta.visibility, "onlyMe");
  assert.equal(result.meta.spoiler, true);
});

test("direct replies and quick replies use the current parent policy and cannot commit without metadata", async () => {
  for (const options of [{ closed: true }, { hidden: true }]) {
    const f = fixture(options);
    await assert.rejects(f.post.create({ content: "Reply", parentId: "original", meta: { visibility: "inherit" } }));
    await assert.rejects(f.quickReply());
    assert.deepEqual(f.events, []);
  }
  const f = fixture({ failAt: 1 });
  await assert.rejects(f.quickReply(), /Policy write failed/);
  await assert.rejects(f.post.create({ content: "Reply", parentId: "original" }), /Policy write failed/);
  assert.deepEqual(f.events, ["post", "policy", "post", "policy"]);
  assert.deepEqual(f.posts, []);
});

test("public attachment storage cannot be used as restricted post, article, reply or thread media", async () => {
  const f = fixture();
  const content = "Draft";
  const imageUrl = "https://example.test/image.jpg";
  const gallery = [imageUrl];
  const refusal = { code: "BAD_REQUEST", message: "composer.publicImagesOnly" };
  for (const meta of [
    { visibility: "onlyMe" }, { visibility: "closeFriends" }, { visibility: "friends" },
    { visibility: "list", friendsListId: "mine" },
  ] as const) {
    await assert.rejects(f.post.create({ content, meta, imageUrl }), refusal);
    await assert.rejects(f.post.create({ content, meta, linkImage: imageUrl }), refusal);
    await assert.rejects(f.post.create({ content, meta: { ...meta, gallery } }), refusal);
    await assert.rejects(f.social.createThread({ text: content, ...meta, gallery }), refusal);
    await assert.rejects(f.social.createArticle({ title: "News", content, ...meta, imageUrl }), refusal);
    await assert.rejects(f.social.setPostMeta({ postId: "legacy", ...meta, gallery }), refusal);
  }
  await assert.rejects(f.social.setPostMeta({ postId: "legacy", gallery }), refusal);
  await assert.rejects(f.post.create({ content, parentId: "original", imageUrl }), refusal);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.posts, []);
});

test("private accounts cannot request a composer PUT or publish a saved public attachment", async () => {
  const f = fixture({ privateOwner: true });
  const imageUrl = "https://example.test/image.jpg";
  const refusal = { code: "BAD_REQUEST", message: "composer.publicImagesOnly" };
  await assert.rejects(f.upload.createPresignedUpload({
    purpose: "publicPost", contentType: "image/png", size: 12,
  }), refusal);
  await assert.rejects(f.post.create({ content: "Draft", meta: { visibility: "public" }, imageUrl }), refusal);
  await assert.rejects(f.social.createThread({ text: "Draft", visibility: "public", gallery: [imageUrl] }), refusal);
  assert.deepEqual(f.events, []);
});

test("public attachments, restricted links, and narrowing legacy posts remain available", async () => {
  const f = fixture();
  const url = "https://example.test/photo.jpg";
  const post = await f.post.create({ content: "Photo", meta: { visibility: "public" }, imageUrl: url });
  assert.equal(post.imageUrl, url);
  const links = await f.post.create({ content: url, linkUrl: url, meta: { visibility: "onlyMe" } });
  assert.equal(links.linkUrl, url);
  assert.equal(links.content, url);
  const edited = await f.social.setPostMeta({ postId: "legacy", visibility: "friends" });
  assert.equal(edited.meta.visibility, "friends");
  const clear = await f.social.setPostMeta({ postId: "legacy", gallery: [] });
  assert.deepEqual(clear.meta.gallery, []);
});

test("elapsed schedules are rejected before writes and pending schedules do not notify", async () => {
  const f = fixture();
  const post = { content: "@reader hello", meta: { visibility: "public" } } as const;
  const scheduledAt = new Date(Date.now() - 10_000).toISOString();
  await assert.rejects(f.post.create({ ...post, scheduledAt }), { code: "BAD_REQUEST" });
  assert.deepEqual(f.events, []);
  await f.post.create({ ...post, scheduledAt: new Date("2099-01-01").toISOString() });
  assert.deepEqual(f.events, ["post", "policy", "commit"]);
});


test("legacy chat presigns from stale clients require an explicit conversation before any storage work", async () => {
  const f = fixture();
  await assert.rejects(f.upload.createPresignedUpload({
    purpose: "chat", contentType: "image/png", size: 12,
  }), {code: "PRECONDITION_FAILED"});
  assert.deepEqual(f.events, []);
});
