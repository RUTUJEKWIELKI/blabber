import { randomUUID } from "node:crypto";

import { redactRestrictedContent } from "./content-policy";
import { createRedisBus, EventDeduper, readRedisUrl, type RedisBus } from "./redis";

/**
 * Realtime bus: chat router publishes, the server's SSE endpoint
 * (apps/server/src/realtime.ts) subscribes per connected user.
 *
 * Default: in-memory, single-instance (polling fallbacks cover gaps).
 * With REDIS_URL set, events are also published to Redis pub/sub and
 * events from other instances are delivered locally, deduplicated by
 * event id (Etap 1) — so several server instances share one event stream.
 */

export type RealtimeEvent = {
  /** Unique event id (assigned by publish when absent). */
  id?: string;
  /** message | message-edited | message-deleted | reaction | typing | read |
   *  delivered | conversation | incoming-call | call-signal | live |
   *  channel-comment | post-published */
  type: string;
  conversationId?: string;
  /** Serialized message DTO for message events. */
  message?: unknown;
  /** Actor (sender / typer / reader / caller). */
  userId?: string;
  callId?: string;
  roomId?: string;
  payload?: unknown;
};

const messageHints = new Set(["message", "message-edited", "message-deleted", "reaction", "channel-comment"]);
const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : undefined;

/**
 * Chat listeners refetch as their own account. Never fan an author's full
 * DTO (which can include signed media links, private polls and excerpts) out
 * through an SSE stream or Redis. Apply on inbound Redis too during upgrades.
 * Signaling and LiveKit controls are separate protocols, not text messages.
 */
export function realtimeWireEvent(event: RealtimeEvent): RealtimeEvent {
  // Native MLS wakeups must remain account-level, content-free hints even
  // when a stale Redis producer supplies extra fields. A browser obtains
  // ciphertext only through its independently authorized signed read.
  if (event.type === "native-mls-hint") {
    return { type: "native-mls-hint", ...(typeof event.id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(event.id) && { id: event.id }) };
  }
  const payload = record(event.payload);
  const liveText = event.type === "live" && payload && ("message" in payload || "reaction" in payload || "messageId" in payload);
  if (!messageHints.has(event.type) && !liveText) {
    return event.type === "call-signal" ? event : redactRestrictedContent(event);
  }
  const messageId = payload?.messageId ?? record(event.message)?.id ?? record(payload?.message)?.id;
  return {
    type: event.type,
    ...(typeof event.id === "string" && { id: event.id }),
    ...(typeof event.conversationId === "string" && { conversationId: event.conversationId }),
    ...(typeof event.roomId === "string" && { roomId: event.roomId }),
    ...(typeof event.userId === "string" && { userId: event.userId }),
    ...(typeof messageId === "string" && { payload: { messageId } }),
  };
}

export type RealtimeListener = (event: RealtimeEvent) => void;

const listeners = new Map<string, Set<RealtimeListener>>();
const deduper = new EventDeduper();
let redisBus: RedisBus | null = null;
let redisInitAttempted = false;

function deliverLocal(userIds: Iterable<string>, event: RealtimeEvent): void {
  for (const userId of new Set(userIds)) {
    const set = listeners.get(userId);
    if (!set) continue;
    for (const listener of [...set]) {
      try {
        listener(event);
      } catch {
        // A dead SSE socket must never break the mutation that published.
      }
    }
  }
}

/**
 * Start the Redis bridge when REDIS_URL is configured. Idempotent; called
 * lazily on first publish/subscribe and explicitly by the server at boot.
 * Returns true when Redis mode is active.
 */
export function initRealtimeRedis(env: Record<string, string | undefined> = process.env): boolean {
  if (redisBus) return true;
  if (redisInitAttempted) return false;
  redisInitAttempted = true;
  const url = readRedisUrl(env);
  if (!url) return false;
  redisBus = createRedisBus({
    url,
    onEnvelope: (envelope) => {
      if (!deduper.check(envelope.id)) return;
      deliverLocal(envelope.userIds, realtimeWireEvent(envelope.event as RealtimeEvent));
    },
  });
  return true;
}

export async function closeRealtimeRedis(): Promise<void> {
  await redisBus?.close();
  redisBus = null;
  redisInitAttempted = false;
}

/** Subscribe one connection for a user; returns the unsubscribe function. */
export function subscribe(userId: string, listener: RealtimeListener): () => void {
  initRealtimeRedis();
  let set = listeners.get(userId);
  if (!set) {
    set = new Set();
    listeners.set(userId, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(userId);
  };
}

/** Deliver an event to every live connection of the given users. */
export function publish(userIds: Iterable<string>, event: RealtimeEvent): void {
  initRealtimeRedis();
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const safe = realtimeWireEvent(event);
  const withId: RealtimeEvent = { ...safe, id: safe.type === "native-mls-hint" ? safe.id ?? randomUUID() : event.id ?? randomUUID() };
  deduper.check(withId.id!);
  deliverLocal(ids, withId);
  redisBus?.publish(ids, withId, withId.id);
}

/** Live connection count (all users, or one user when given). Diagnostics. */
export function subscriberCount(userId?: string): number {
  if (userId) return listeners.get(userId)?.size ?? 0;
  let total = 0;
  for (const set of listeners.values()) total += set.size;
  return total;
}
