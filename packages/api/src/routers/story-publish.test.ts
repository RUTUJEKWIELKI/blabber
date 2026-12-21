import assert from "node:assert/strict";
import { test } from "node:test";

import { canViewStory } from "../lib/social";
import { socialRouter } from "./social";

function database(metadataError = false) {
  type Content = { id: string; userId: string; text: string; expiresAt: Date; createdAt: Date };
  type Meta = { storyId: string; audience: string; customAudience?: string[] };
  const stories = new Map<string, Content>();
  const metadata = new Map<string, Meta>();
  let transactions = 0;
  let metadataAttempts = 0;
  const story = (rows: Map<string, Content>) => ({
    create: async ({ data }: { data: Omit<Content, "id" | "createdAt"> }) => {
      const row = { ...data, id: "test-story", createdAt: new Date() };
      rows.set(row.id, row);
      return row;
    },
  });
  const storyMeta = (rows: Map<string, Meta>) => ({
    create: async ({ data }: { data: Meta }) => {
      metadataAttempts++;
      if (metadataError) throw new Error("test metadata write failed");
      rows.set(data.storyId, data);
      return data;
    },
  });
  const user = { findUnique: async () => ({ id: "author", suspendedUntil: null }) };
  const db = {
    user,
    story: story(stories),
    storyMeta: storyMeta(metadata),
    // Keep transaction reads/writes isolated in this fixture until callback success.
    $transaction: async <T>(run: (tx: { story: ReturnType<typeof story>; storyMeta: ReturnType<typeof storyMeta> }) => Promise<T>) => {
      transactions++;
      const pendingStories = new Map(stories);
      const pendingMetadata = new Map(metadata);
      const value = await run({ story: story(pendingStories), storyMeta: storyMeta(pendingMetadata) });
      for (const [id, row] of pendingStories) stories.set(id, row);
      for (const [id, row] of pendingMetadata) metadata.set(id, row);
      return value;
    },
  };
  return {
    api: socialRouter.createCaller({ db, session: { user: { id: "author" } } } as never),
    stories,
    metadata,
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
