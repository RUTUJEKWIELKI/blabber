import assert from "node:assert/strict";
import { test } from "node:test";

import { canViewStory } from "../lib/social";
import { serializeStory, socialRouter } from "./social";

function database(metadataError = false) {
  type Content = { id: string; userId: string; text: string; expiresAt: Date; createdAt: Date };
  type Meta = {
    storyId: string; audience?: string; customAudience?: string[] | null;
    highlightId?: string | null; authorId?: string;
  };
  type Highlight = { id: string; ownerId: string; title: string; coverUrl?: string | null };
  const stories = new Map<string, Content>();
  const metadata = new Map<string, Meta>();
  const highlights = new Map<string, Highlight>();
  let transactions = 0;
  let metadataAttempts = 0;
  const story = (rows: Map<string, Content>) => ({
    create: async ({ data }: { data: Omit<Content, "id" | "createdAt"> }) => {
      const row = { ...data, id: "test-story", createdAt: new Date() };
      rows.set(row.id, row);
      return row;
    },
    findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
  });
  const storyMeta = (rows: Map<string, Meta>) => ({
    create: async ({ data }: { data: Meta }) => {
      metadataAttempts++;
      if (metadataError) throw new Error("test metadata write failed");
      rows.set(data.storyId, data);
      return data;
    },
    findUnique: async ({ where }: { where: { storyId: string } }) => rows.get(where.storyId) ?? null,
    upsert: async ({ where, create, update }: {
      where: { storyId: string }; create: Meta; update: Partial<Meta>;
    }) => {
      metadataAttempts++;
      if (metadataError) throw new Error("test metadata write failed");
      const row: Meta = { ...rows.get(where.storyId), ...(rows.has(where.storyId) ? update : create), storyId: where.storyId };
      rows.set(where.storyId, row);
      return row;
    },
  });
  const storyHighlight = (rows: Map<string, Highlight>) => ({
    create: async ({ data }: { data: Omit<Highlight, "id"> }) => {
      const row = { ...data, id: `highlight-${rows.size + 1}` };
      rows.set(row.id, row);
      return row;
    },
    findFirst: async ({ where }: { where: { id: string; ownerId: string; title: string } }) =>
      [...rows.values()].find((row) =>
        row.id === where.id && row.ownerId === where.ownerId && row.title === where.title) ?? null,
  });
  const user = { findUnique: async () => ({ id: "author", suspendedUntil: null }) };
  const db = {
    user,
    story: story(stories),
    storyMeta: storyMeta(metadata),
    storyHighlight: storyHighlight(highlights),
    // Keep transaction reads/writes isolated in this fixture until callback success.
    $transaction: async <T>(run: (tx: {
      story: ReturnType<typeof story>; storyMeta: ReturnType<typeof storyMeta>;
      storyHighlight: ReturnType<typeof storyHighlight>;
      $queryRaw: (strings: TemplateStringsArray, id: string) => Promise<Content[]>;
    }) => Promise<T>) => {
      transactions++;
      const pendingStories = new Map(stories);
      const pendingMetadata = new Map(metadata);
      const pendingHighlights = new Map(highlights);
      const value = await run({
        $queryRaw: async (strings, id) => {
          assert.match(strings.join("?"), /FROM "story" WHERE id = \? FOR UPDATE/i);
          const row = pendingStories.get(id);
          return row ? [row] : [];
        },
        story: story(pendingStories), storyMeta: storyMeta(pendingMetadata),
        storyHighlight: storyHighlight(pendingHighlights),
      });
      for (const [id, row] of pendingStories) stories.set(id, row);
      for (const [id, row] of pendingMetadata) metadata.set(id, row);
      for (const [id, row] of pendingHighlights) highlights.set(id, row);
      return value;
    },
  };
  return {
    api: socialRouter.createCaller({ db, session: { user: { id: "author", username: "author" } } } as never),
    stories,
    metadata,
    highlights,
    get transactions() { return transactions; },
    get metadataAttempts() { return metadataAttempts; },
  };
}

test("a failed private story metadata write leaves no implicit public story", async () => {
  const fixture = database(true);
  await assert.rejects(fixture.api.createStory2({ text: "For my list", audience: "custom", customAudienceIds: ["friend"] }), /test metadata write failed/);
  assert.equal(fixture.metadataAttempts, 1);
  assert.equal(fixture.stories.size, 0);
  assert.equal(fixture.metadata.size, 0);
  assert.equal(fixture.transactions, 1);
});

test("successful private publication commits its audience and content together", async () => {
  const fixture = database();
  const result = await fixture.api.createStory2({ text: "For my list", audience: "custom", customAudienceIds: ["friend", "friend"] });
  const story = fixture.stories.get(result.story.id)!;
  const meta = fixture.metadata.get(result.story.id)!;
  assert.equal(story.text, "For my list");
  assert.deepEqual(result.story.customAudience, ["friend"]);
  assert.equal(fixture.transactions, 1);
  for (const [viewerId, expected] of [["friend", true], ["follower-not-on-list", false]] as const) {
    assert.equal(canViewStory({ viewerId, authorId: story.userId, audience: meta.audience, customAudience: meta.customAudience, closeFriendAuthorIds: new Set() }), expected);
  }
});

test("an empty custom audience is rejected at publish and on audience change", async () => {
  const fixture = database();
  await assert.rejects(
    fixture.api.createStory2({ text: "Nobody", audience: "custom", customAudienceIds: [] }),
    { code: "BAD_REQUEST" });
  await assert.rejects(
    fixture.api.createStory2({ text: "Nobody", audience: "custom" }),
    { code: "BAD_REQUEST" });
  assert.equal(fixture.stories.size, 0);
  const { story } = await fixture.api.createStory2({ text: "Hello" });
  await assert.rejects(
    fixture.api.setStoryAudience({ storyId: story.id, audience: "custom", customAudienceIds: [] }),
    { code: "BAD_REQUEST" });
  assert.equal(fixture.metadata.get(story.id)?.audience, "everyone");
  assert.deepEqual(
    await fixture.api.setStoryAudience({ storyId: story.id, audience: "custom", customAudienceIds: ["friend"] }),
    { audience: "custom" });
});

test("incomplete layers alone cannot publish an empty story", async () => {
  const fixture = database();
  await assert.rejects(
    fixture.api.createStory2({ elements: [{ type: "quiz", question: "?", options: ["only"] }] }),
    { code: "BAD_REQUEST" });
  await assert.rejects(
    fixture.api.createStory2({ elements: [{ type: "mystery" }] }),
    { code: "BAD_REQUEST" });
  assert.equal(fixture.stories.size, 0);
  // The same incomplete layer next to real text is dropped, not fatal.
  const { story } = await fixture.api.createStory2({
    text: "Real content", elements: [{ type: "quiz", question: "?", options: ["only"] }],
  });
  assert.deepEqual(story.elements, []);
});

test("creating a highlight with a story is atomic and retry-safe", async () => {
  const fixture = database();
  const { story } = await fixture.api.createStory2({ text: "Keep me" });
  const first = await fixture.api.createHighlight({ title: "Trip", storyId: story.id });
  assert.equal(fixture.highlights.size, 1);
  assert.equal(fixture.metadata.get(story.id)?.highlightId, first.id);
  // A retry after a lost response returns the same highlight, no copy.
  const retry = await fixture.api.createHighlight({ title: "Trip", storyId: story.id });
  assert.equal(retry.id, first.id);
  assert.equal(fixture.highlights.size, 1);
  // A different title is a deliberate new highlight.
  const other = await fixture.api.createHighlight({ title: "Other", storyId: story.id });
  assert.notEqual(other.id, first.id);
  assert.equal(fixture.highlights.size, 2);
});

test("a failed highlight attach leaves no empty highlight", async () => {
  const fixture = database();
  const { story } = await fixture.api.createStory2({ text: "Keep me" });
  await assert.rejects(
    fixture.api.createHighlight({ title: "Trip", storyId: "missing-story" }),
    { code: "NOT_FOUND" });
  assert.equal(fixture.highlights.size, 0);
  assert.equal(fixture.metadata.get(story.id)?.highlightId ?? null, null);
});

test("viewers do not learn the custom audience or other co-authors", () => {
  const story = {
    id: "s1", userId: "author", mediaUrl: null, text: "hi", background: null,
    createdAt: new Date(), expiresAt: new Date(),
  };
  const meta = {
    audience: "custom", customAudience: ["friend", "other"],
    coAuthors: [{ userId: "friend", status: "accepted" }, { userId: "other", status: "invited" }],
    elements: [],
  };
  const asAuthor = serializeStory(story, meta, "author", true);
  assert.deepEqual(asAuthor.customAudience, ["friend", "other"]);
  assert.equal(asAuthor.coAuthors.length, 2);
  const asFriend = serializeStory(story, meta, "friend", false);
  assert.deepEqual(asFriend.customAudience, []);
  assert.deepEqual(asFriend.coAuthors, [{ userId: "friend", status: "accepted" }]);
  assert.equal(asFriend.myCoAuthorStatus, "accepted");
  const asStranger = serializeStory(story, meta, "", false);
  assert.deepEqual(asStranger.customAudience, []);
  assert.deepEqual(asStranger.coAuthors, []);
});
