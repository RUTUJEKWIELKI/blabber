import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { beta5Router } from "./beta5";

function discovery() {
  const { db: policy, posts, metadata, blocks } = notificationFixture([
    "main", "friends", "warning", "spoiler", "noMeta", "nested", "reply", "hiddenReply", "warnedReply",
  ]);
  const [main, , , , , nested, reply, hiddenReply, warnedReply] = posts;
  main!.content = "Visible #topic ||#veiled||";
  for (const post of posts.slice(1)) post.content = "Visible #topic #withheld";
  nested!.parentId = "friends";
  for (const child of [reply, hiddenReply, warnedReply]) child!.parentId = "main";
  reply!.content = "Other comment";
  metadata[1]!.visibility = "friends";
  metadata[2]!.contentWarning = "Sensitive";
  metadata[3]!.spoiler = true;
  metadata[7]!.visibility = "onlyMe";
  metadata[8]!.contentWarning = "Sensitive";
  metadata.splice(4, 1);
  const media = (id: string) => ({
    imageUrl: "https://example.test/" + id, imageAlt: "Alt ||veiled||", linkTitle: "veiled",
  });
  const snapshot = posts.map(row => ({ ...row, ...media(row.id) }));
  const db = {
    ...policy,
    searchHistory: { findMany: async () => [] },
    post: {
      findMany: async ({ where, select }: any) => {
        if (where.id?.in) return snapshot.filter(row => where.id.in.includes(row.id));
        if (select.quotedPostId) return posts.filter(row => row.parentId);
        assert.equal(where.scheduledAt, null, "overdue queued posts are not published");
        if (where.content) return posts.map(({ id, authorId, content }) => ({ id, authorId, content }));
        return posts.filter(row => row !== reply).map(row => ({
          ...row, createdAt: new Date(), ...media(row.id),
          author: { id: row.authorId, name: "Writer", username: "writer", image: null },
          _count: { likes: 1, replies: 3 },
        }));
      },
    },
    postMetaSocial: {
      findMany: async ({ where }: any) => (await policy.postMetaSocial.findMany({ where }))
        .map(meta => ({ ...meta, gallery: ["https://example.test/gallery/" + meta.postId] })),
    },
  };
  const api = beta5Router.createCaller({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never);
  return { api, metadata, blocks, snapshot };
}

test("discovery gates posts, media, reply totals and autocomplete before matching or counting", async () => {
  const { api, metadata } = discovery();
  const results = await api.searchAll({ query: "#topic", kind: "posts" });
  assert.deepEqual(results.posts.map(row => [row.id, row.replyCount, row.likeCount]), [["main", 1, 1]]);
  assert.deepEqual(results.media.map(row => row.id), ["main"]);
  assert.deepEqual(results.hashtags, [{ tag: "topic", count: 1 }]);
  assert.deepEqual(results.suggestions, ["#topic"]);
  assert.doesNotMatch(JSON.stringify(results), /veiled|withheld/);
  for (const query of ["veiled", "withheld", "withhld", "veild"]) {
    const matches = await api.searchAll({ query, kind: "media" });
    assert.deepEqual([matches.posts, matches.media, matches.hashtags, matches.suggestions, matches.didYouMean],
      [[], [], [], [], []]);
  }
  metadata[0]!.visibility = "onlyMe";
  const changed = await api.searchAll({ query: "#topic", kind: "posts" });
  assert.deepEqual([changed.posts, changed.media, changed.hashtags, changed.suggestions], [[], [], [], []]);
});

test("media library uses only current preview metadata and honors block changes", async () => {
  const { api, blocks } = discovery();
  const library = await api.mediaLibrary({ scope: "all" });
  assert.deepEqual(library.map(row => [row.id, row.gallery]), [["main", ["https://example.test/gallery/main"]]]);
  assert.doesNotMatch(JSON.stringify(library), /veiled|withheld/);
  blocks.push({ blockerId: "writer", blockedId: "reader" });
  assert.deepEqual(await api.mediaLibrary({ scope: "all" }), []);
});

test("a stale image URL cannot appear in a later authorized snapshot", async () => {
  const { api, snapshot } = discovery();
  snapshot[0]!.imageUrl = "https://example.test/replacement";
  const results = await api.searchAll({ query: "#topic", kind: "media" });
  assert.deepEqual(results.media, []);
  assert.deepEqual(results.posts, []);
  assert.deepEqual(await api.mediaLibrary(), []);
});
