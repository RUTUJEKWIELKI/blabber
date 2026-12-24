import assert from "node:assert/strict";
import test from "node:test";
import { initRealtimeRedis, publish, realtimeWireEvent, subscribe, type RealtimeEvent } from "./realtime";

const secret = "private-canary-not-for-the-stream";
const dto = { id: "msg-7", content: secret, mediaUrl: `https://private.example/${secret}`, mediaName: secret,
  replyTo: { content: secret }, reactions: [{ emoji: secret }], poll: { question: secret } };

test("all chat event variants retain routing IDs, never the DTO, including legacy frames", () => {
  const base = { conversationId: "thread", userId: "sender", id: "event" };
  for (const type of ["message", "message-edited", "message-deleted", "reaction", "channel-comment", "live"]) {
    const event = { type, ...base, message: dto, payload: { messageId: dto.id, message: dto, comment: dto, emoji: secret }, extra: secret };
    const safe = realtimeWireEvent(event);
    assert.deepEqual(safe, { ...base, type, payload: { messageId: dto.id } });
    assert.deepEqual(realtimeWireEvent(safe), safe);
    assert.ok(!JSON.stringify(safe).includes(secret));
  }
  assert.deepEqual(realtimeWireEvent({ type: "live", roomId: "room", payload: { message: dto } }),
    { type: "live", roomId: "room", payload: { messageId: dto.id } });
  for (const original of [
    { type: "call-signal", payload: { signalType: "ice", data: "candidate" } },
    { type: "live", payload: { waiting: true, sessionId: "call" } },
    { type: "read", payload: { readAt: "2026-01-01" } },
  ]) assert.deepEqual(realtimeWireEvent(original), original);
});

test("a local subscriber only sees a history invalidation hint", () => {
  initRealtimeRedis({});
  const seen: RealtimeEvent[] = [];
  const stop = subscribe("recipient", event => seen.push(event));
  try { publish(["recipient"], { type: "message", conversationId: "thread", message: dto }); } finally { stop(); }
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0]?.payload, { messageId: dto.id });
  assert.ok(!JSON.stringify(seen).includes(secret));
});
