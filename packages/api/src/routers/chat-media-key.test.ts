import assert from "node:assert/strict";
import { test } from "node:test";

import { initRealtimeRedis } from "../lib/realtime";
import { chatRouter } from "./chat";

// Keep the router fixture in-process even on runners configured with Redis.
initRealtimeRedis({});

const OWN_KEY = "private/uploads/self/123e4567-e89b-12d3-a456-426614174000.png";
const FOREIGN_KEY = "private/uploads/peer/123e4567-e89b-12d3-a456-426614174000.png";

function fixture() {
  const metas: Array<Record<string, unknown>> = [];
  const conversation = { id: "room", type: "group", disappearingSeconds: null };
  const db = {
    $transaction: (write: (tx: unknown) => Promise<unknown>): Promise<unknown> => write(db),
    $queryRaw: async () => [{ value: 1 }],
    user: { findUnique: async () => ({ suspendedUntil: null, name: "Self" }) },
    conversation: {
      findUnique: async () => conversation,
      updateMany: async () => ({ count: 1 }),
    },
    conversationParticipant: {
      findUnique: async () => ({ role: "member", status: "active" }),
      findMany: async () => [],
    },
    message: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "msg-1",
        conversationId: "room",
        senderId: "self",
        sender: { id: "self", name: "Self", username: "self", image: null },
        content: data.content ?? null,
        mediaUrl: data.mediaUrl ?? null,
        mediaType: data.mediaType ?? null,
        mediaName: data.mediaName ?? null,
        sticker: null,
        replyTo: null,
        reactions: [],
        poll: null,
        forwardedFromId: null,
        editedAt: null,
        deletedAt: null,
        pinnedAt: null,
        scheduledAt: null,
        expiresAt: null,
        viewCount: 0,
        createdAt: new Date(),
      }),
    },
    messageMeta: {
      findUnique: async () => null,
      findMany: async () => metas,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        metas.push({ messageId: "msg-1", ...data });
      },
    },
  };
  const api = chatRouter.createCaller({
    db,
    session: { user: { username: "fixture_user", id: "self" } },
  } as never);
  return { api, metas };
}

test("sendMessage rejects another user's mediaKey", async () => {
  const { api, metas } = fixture();
  await assert.rejects(
    api.sendMessage({ conversationId: "room", mediaKey: FOREIGN_KEY, mediaType: "image" }),
    { code: "BAD_REQUEST", message: "Invalid attachment" },
  );
  assert.deepEqual(metas, []);
});

test("sendMessage accepts an own mediaKey and never returns it in the DTO", async () => {
  const { api, metas } = fixture();
  const dto = await api.sendMessage({
    conversationId: "room",
    mediaKey: OWN_KEY,
    mediaType: "image",
    mediaName: "photo.png",
  });
  assert.equal(metas[0]?.mediaKey, OWN_KEY);
  assert.equal("mediaKey" in dto, false);
  // The key may only appear inside the presigned mediaUrl (when S3 is
  // configured, as in CI); it is never a standalone DTO field, and
  // sendMessage rejects reusing another user's key.
  const { mediaUrl, ...rest } = dto as { mediaUrl?: string | null };
  assert.equal(JSON.stringify(rest).includes(OWN_KEY), false);
  if (mediaUrl) assert.ok(mediaUrl.includes("X-Amz-Signature="));
});
