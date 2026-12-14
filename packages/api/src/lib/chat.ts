/**
 * Pure chat permission/visibility helpers. No DB, no I/O: the router feeds
 * rows in and these decide. Kept separate so the rules that matter
 * (channel write access, @everyone, message requests, disappearing and
 * scheduled messages) are unit-testable without a Prisma client.
 */

export type ConversationType = "dm" | "group" | "channel";
export type ParticipantRole = "owner" | "admin" | "moderator" | "member" | "subscriber";
export type ParticipantStatus = "active" | "request" | "invited" | "left" | "removed";
export type WhoCan = "everyone" | "following" | "nobody";

/** Roles that moderate a conversation (pin/delete others, @everyone, invites). */
export function isModeratorRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "moderator";
}

/** Roles that administer a conversation (settings, members, invite links). */
export function isAdminRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/**
 * May this participant post? Only active participants write at all; in a
 * channel only owner/admin/moderator post (subscribers and plain members
 * read); subscribers never write anywhere. DM request handling (the
 * one-message-until-accepted rule) lives in the router, because it needs
 * the other participant's status and a message count.
 */
export function canWriteInConversation(
  type: string,
  role: string | null | undefined,
  status: string | null | undefined,
): boolean {
  if (status !== "active") return false;
  if (role === "subscriber") return false;
  if (type === "channel") return isModeratorRole(role);
  return role === "owner" || role === "admin" || role === "moderator" || role === "member";
}

/** @everyone pings the whole conversation: moderators only. */
export function canUseEveryone(role: string | null | undefined): boolean {
  return isModeratorRole(role);
}

export function containsEveryone(content: string | null | undefined): boolean {
  return /(^|\s)@everyone\b/i.test(content ?? "");
}

export type MessageVisibilityInput = {
  senderId: string;
  scheduledAt?: Date | string | null;
  expiresAt?: Date | string | null;
};

const toTime = (value: Date | string | null | undefined): number | null => {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

/**
 * Scheduled messages are visible only to their author until due;
 * disappearing messages vanish for everyone (author included) at expiry.
 * Deleted messages stay visible as tombstones (content nulled by the DTO).
 */
export function isMessageVisible(
  message: MessageVisibilityInput,
  viewerId: string,
  now: Date = new Date(),
): boolean {
  const expiresAt = toTime(message.expiresAt);
  if (expiresAt !== null && expiresAt <= now.getTime()) return false;
  const scheduledAt = toTime(message.scheduledAt);
  if (scheduledAt !== null && scheduledAt > now.getTime() && message.senderId !== viewerId) {
    return false;
  }
  return true;
}

/**
 * Does a first DM land in the recipient's message requests?
 * - chatWhoCanMessage "nobody": always a request (never a hard block here;
 *   blocks are enforced separately in the router).
 * - "following": a request unless the recipient follows the sender
 *   ("people I follow can message me directly").
 * - "everyone": direct, unless the recipient is private and the sender
 *   does not follow them.
 */
export function dmNeedsRequest(input: {
  recipientIsPrivate: boolean;
  senderFollowsRecipient: boolean;
  recipientFollowsSender: boolean;
  chatWhoCanMessage: string | null | undefined;
}): boolean {
  if (input.chatWhoCanMessage === "nobody") return true;
  if (input.chatWhoCanMessage === "following") return !input.recipientFollowsSender;
  return input.recipientIsPrivate && !input.senderFollowsRecipient;
}

/**
 * May the caller ring this person? "following" means the callee follows
 * the caller; "nobody" never rings. Group/channel calls skip this check
 * in the router (membership is the gate there).
 */
export function canReceiveCall(input: {
  chatWhoCanCall: string | null | undefined;
  calleeFollowsCaller: boolean;
}): boolean {
  if (input.chatWhoCanCall === "nobody") return false;
  if (input.chatWhoCanCall === "following") return input.calleeFollowsCaller;
  return true;
}

/** Expiry instant for a disappearing message, or null when it never expires. */
export function disappearingExpiresAt(
  now: Date,
  seconds: number | null | undefined,
): Date | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(now.getTime() + seconds * 1000);
}

export type UnreadMessageInput = MessageVisibilityInput & {
  createdAt: Date | string;
  deletedAt?: Date | string | null;
};

/**
 * Unread = visible messages from other people newer than lastReadAt
 * (everything when never read). Own, deleted, not-yet-due scheduled and
 * already-expired messages never count.
 */
export function countUnread(
  messages: UnreadMessageInput[],
  viewerId: string,
  lastReadAt: Date | string | null | undefined,
  now: Date = new Date(),
): number {
  const readTime = toTime(lastReadAt);
  return messages.filter((message) => {
    if (message.senderId === viewerId) return false;
    if (message.deletedAt) return false;
    if (!isMessageVisible(message, viewerId, now)) return false;
    const created = toTime(message.createdAt);
    return created !== null && (readTime === null || created > readTime);
  }).length;
}

export function isMuted(
  mutedUntil: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  const until = toTime(mutedUntil);
  return until !== null && until > now.getTime();
}

/** Tally a chat poll's { userId: optionIndex } map for the DTO. */
export function tallyPollVotes(
  pollVotes: Record<string, unknown> | null | undefined,
  optionCount: number,
  viewerId: string,
): { counts: number[]; total: number; myVote: number | null } {
  const counts = Array.from({ length: optionCount }, () => 0);
  let myVote: number | null = null;
  for (const [userId, raw] of Object.entries(pollVotes ?? {})) {
    const index = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(index) || index < 0 || index >= optionCount) continue;
    counts[index] = (counts[index] ?? 0) + 1;
    if (userId === viewerId) myVote = index;
  }
  return { counts, total: counts.reduce((sum, n) => sum + n, 0), myVote };
}

/**
 * Who gets a push for a new message: everyone addressed except people
 * who muted this conversation (mutedUntil in the future). Muting used
 * to only hide the badge in the UI while pushes kept arriving.
 */
export function pushRecipientIds(
  rows: Array<{ userId: string; mutedUntil?: Date | string | null }>,
  now: Date = new Date(),
): string[] {
  return rows.filter((row) => !isMuted(row.mutedUntil, now)).map((row) => row.userId);
}

/**
 * May this conversation be listed inside a space for this viewer?
 * Public channels are discoverable; groups (and private channels) only
 * for their active members — otherwise any space would leak the name,
 * description and member count of private groups added to it.
 */
export function isSpaceConversationVisible(
  conversation: { type: string; isPublic?: boolean | null },
  viewerIsActiveMember: boolean,
): boolean {
  if (viewerIsActiveMember) return true;
  return conversation.type === "channel" && Boolean(conversation.isPublic);
}

/**
 * Channel view counting dedupe. The messages query increments viewCount
 * for the fetched page, but the client polls it every few seconds, so a
 * single reader inflated every post's counter by ~12/minute. A view now
 * counts at most once per (viewer, conversation, page cursor) per TTL
 * window. In-memory per instance: with several instances a reader can
 * count once per instance per window — still bounded, unlike polling.
 * The map is size-capped; expired entries are swept lazily on insert.
 */
export function createChannelViewDeduper(options?: {
  ttlMs?: number;
  maxEntries?: number;
}): (key: string, now?: number) => boolean {
  const ttlMs = options?.ttlMs ?? 10 * 60_000;
  const maxEntries = options?.maxEntries ?? 10_000;
  const seen = new Map<string, number>();
  return (key, now = Date.now()) => {
    const last = seen.get(key);
    if (last !== undefined && now - last < ttlMs) return false;
    if (seen.size >= maxEntries) {
      for (const [entryKey, at] of seen) {
        if (now - at >= ttlMs) seen.delete(entryKey);
      }
      // Still full of fresh entries: drop the oldest (insertion order).
      while (seen.size >= maxEntries) {
        const oldest = seen.keys().next().value;
        if (oldest === undefined) break;
        seen.delete(oldest);
      }
    }
    seen.set(key, now);
    return true;
  };
}
