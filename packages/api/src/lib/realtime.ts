/**
 * In-memory realtime bus: chat router publishes, the server's SSE endpoint
 * (apps/server/src/realtime.ts) subscribes per connected user.
 *
 * Single-instance only, like the upload rate limiter: with several server
 * instances an event reaches only the users connected to the instance that
 * handled the mutation. Polling fallbacks (messages list, pollSignals)
 * cover correctness; this bus is for liveness. Move to Redis pub/sub if
 * the deployment ever scales out.
 */

export type RealtimeEvent = {
  /** message | message-edited | message-deleted | reaction | typing | read |
   *  conversation | incoming-call | call-signal | live */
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

export type RealtimeListener = (event: RealtimeEvent) => void;

const listeners = new Map<string, Set<RealtimeListener>>();

/** Subscribe one connection for a user; returns the unsubscribe function. */
export function subscribe(userId: string, listener: RealtimeListener): () => void {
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

/** Live connection count (all users, or one user when given). Diagnostics. */
export function subscriberCount(userId?: string): number {
  if (userId) return listeners.get(userId)?.size ?? 0;
  let total = 0;
  for (const set of listeners.values()) total += set.size;
  return total;
}
