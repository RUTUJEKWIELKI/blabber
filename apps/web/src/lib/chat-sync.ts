/**
 * Pure client-sync logic for chat (Etap 1): SSE reconnect backoff,
 * optimistic-message reconciliation, delivery status and history
 * windowing. No React, no I/O — unit-tested in chat-sync.test.ts.
 */

/** Exponential reconnect delay: 1s, 2s, 4s, ... capped at 30s, ±20% jitter. */
export function reconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(1000 * 2 ** Math.max(0, attempt), 30_000);
  const jitter = base * 0.2 * (random() * 2 - 1);
  return Math.round(base + jitter);
}

export type SyncMessageLike = {
  id: string;
  clientMessageId?: string | null;
  senderId?: string;
  createdAt: string;
};

/**
 * Merge server messages with local optimistic ones. A server row replaces
 * the optimistic row with the same clientMessageId (or id); optimistic
 * rows the server has not confirmed yet stay, in chronological order.
 */
export function reconcileMessages<T extends SyncMessageLike>(
  server: readonly T[],
  optimistic: readonly T[],
): T[] {
  // Server receipts are scoped to a conversation AND sender. An unrelated
  // participant's independently chosen ID cannot confirm a local message.
  const receipt = (message: T) => JSON.stringify([message.senderId ?? null, message.clientMessageId]);
  const serverClientIds = new Set(server.filter(message => message.clientMessageId).map(receipt));
  const serverIds = new Set(server.map((message) => message.id));
  const pending = optimistic.filter(
    (message) =>
      !serverIds.has(message.id) &&
      !(message.clientMessageId && serverClientIds.has(receipt(message))),
  );
  const seen = new Set<string>();
  return [...server, ...pending]
    .filter((message) => {
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    })
    .sort((a, b) => {
      const at = new Date(a.createdAt).getTime();
      const bt = new Date(b.createdAt).getTime();
      const diff = (Number.isNaN(at) ? 0 : at) - (Number.isNaN(bt) ? 0 : bt);
      // Same-millisecond rows (optimistic vs server echo, bulk sends)
      // need a deterministic order or the thread reshuffles per render.
      return diff !== 0 ? diff : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

export type MessageStatus = "sending" | "sent" | "delivered" | "read" | "error";

/**
 * Status of an own message from participant watermarks. `others` holds
 * lastDeliveredAt/lastReadAt of the other participants (ISO or null).
 */
export function messageStatus(input: {
  createdAt: string;
  optimistic?: "sending" | "error" | null;
  others: readonly { lastDeliveredAt?: string | null; lastReadAt?: string | null }[];
}): MessageStatus {
  if (input.optimistic) return input.optimistic;
  const created = new Date(input.createdAt).getTime();
  const reached = (value: string | null | undefined) =>
    Boolean(value) && new Date(value!).getTime() >= created;
  if (input.others.some((other) => reached(other.lastReadAt))) return "read";
  if (input.others.some((other) => reached(other.lastDeliveredAt))) return "delivered";
  return "sent";
}

export type WindowRange = { start: number; end: number; topSpacer: number; bottomSpacer: number };

/**
 * Which slice of a long history to render for a scroll position, given
 * per-item heights (estimates allowed). Binary search over prefix sums;
 * `overscan` extra items render on both sides. Spacers preserve the
 * total scroll height.
 */
export function windowRange(input: {
  heights: readonly number[];
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
}): WindowRange {
  const { heights, scrollTop, viewportHeight } = input;
  const overscan = input.overscan ?? 8;
  const total = heights.reduce((sum, height) => sum + height, 0);
  if (!heights.length) return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
  const prefix: number[] = [0];
  for (const height of heights) prefix.push(prefix[prefix.length - 1]! + height);

  const findIndex = (offset: number): number => {
    let low = 0;
    let high = heights.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (prefix[mid + 1]! <= offset) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  const first = findIndex(Math.max(0, scrollTop));
  const last = findIndex(Math.max(0, scrollTop + viewportHeight));
  const start = Math.max(0, first - overscan);
  const end = Math.min(heights.length, last + 1 + overscan);
  return {
    start,
    end,
    topSpacer: prefix[start]!,
    bottomSpacer: total - prefix[end]!,
  };
}

/** Estimated height of a message row for windowing (refined on measure). */
export function estimateMessageHeight(message: {
  content?: string | null;
  mediaType?: string | null;
  sticker?: string | null;
  poll?: unknown;
}): number {
  if (message.poll) return 220;
  if (message.sticker) return 96;
  let height = 64;
  if (message.mediaType === "image" || message.mediaType === "video") height += 260;
  else if (message.mediaType) height += 56;
  const length = message.content?.length ?? 0;
  height += Math.min(240, Math.floor(length / 48) * 22);
  return height;
}
