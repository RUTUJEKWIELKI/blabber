/**
 * Pure helpers for the chat UI: message grouping, conversation-list
 * ordering/filtering, link detection, time labels and small
 * normalizers for the chat API contract. No React, no I/O — everything
 * here is unit-tested in chat-ui.test.ts.
 */

export type ChatMessageLike = {
  id: string;
  senderId: string;
  createdAt: string;
};

export type MessageGroup<T extends ChatMessageLike> = {
  senderId: string;
  dayKey: string;
  messages: T[];
};

/** Local calendar day key, e.g. "2026-12-14". Invalid dates give "". */
export function dayKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function isSameDay(a: string | Date, b: string | Date): boolean {
  const keyA = dayKey(a);
  return keyA !== "" && keyA === dayKey(b);
}

/**
 * Groups consecutive messages from the same sender sent within
 * `gapMs` of each other on the same calendar day. Input is sorted
 * ascending by creation time first, so callers may pass pages in any
 * order. Duplicate ids (overlapping pages / realtime + poll) are
 * dropped, keeping the first occurrence.
 */
export function groupMessages<T extends ChatMessageLike>(
  messages: readonly T[],
  gapMs = 5 * 60_000,
): MessageGroup<T>[] {
  const seen = new Set<string>();
  const sorted = [...messages]
    .filter((message) => {
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    })
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const groups: MessageGroup<T>[] = [];
  for (const message of sorted) {
    const last = groups[groups.length - 1];
    const previous = last?.messages[last.messages.length - 1];
    const withinGap =
      previous !== undefined &&
      new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() <= gapMs;
    if (last && previous && last.senderId === message.senderId && withinGap && isSameDay(previous.createdAt, message.createdAt)) {
      last.messages.push(message);
    } else {
      groups.push({ senderId: message.senderId, dayKey: dayKey(message.createdAt), messages: [message] });
    }
  }
  return groups;
}

/** Deduplicates by id and sorts ascending — for merging message pages. */
export function mergeMessages<T extends ChatMessageLike>(pages: readonly (readonly T[])[]): T[] {
  const byId = new Map<string, T>();
  for (const page of pages) {
    for (const message of page) {
      if (!byId.has(message.id)) byId.set(message.id, message);
    }
  }
  return [...byId.values()].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
}

export type ConversationTimeKind = "today" | "yesterday" | "week" | "older";

/**
 * How a conversation-list timestamp should be rendered: a clock time
 * today, "yesterday", a weekday within the last week, else a date.
 * The caller localizes the kind and formats `date` with Intl.
 */
export function conversationTimeKind(
  isoDate: string | null | undefined,
  now: Date = new Date(),
): { kind: ConversationTimeKind; date: Date } | null {
  if (!isoDate) return null;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  if (isSameDay(date, now)) return { kind: "today", date };
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(date, yesterday)) return { kind: "yesterday", date };
  if (now.getTime() - date.getTime() < 7 * 24 * 60 * 60_000 && date.getTime() < now.getTime()) {
    return { kind: "week", date };
  }
  return { kind: "older", date };
}

/** "14:05" in the given language (24h/12h follows the locale). */
export function formatClockTime(isoDate: string, language: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
}

/** mm:ss (or h:mm:ss past an hour) for voice messages and call timers. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${rest}`;
  return `${minutes}:${rest}`;
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}»"']+$/;

/** All http(s) links in text, trailing punctuation trimmed, deduplicated. */
export function extractLinks(text: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, "");
    if (url && !links.includes(url)) links.push(url);
  }
  return links;
}

export type TextSegment =
  | { type: "text"; value: string }
  | { type: "link"; value: string; href: string };

/** Splits message text into plain and link segments for rendering. */
export function linkifySegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const url = raw.replace(TRAILING_PUNCTUATION, "");
    const start = match.index ?? 0;
    if (!url) continue;
    if (start > cursor) segments.push({ type: "text", value: text.slice(cursor, start) });
    segments.push({ type: "link", value: url, href: url });
    cursor = start + url.length;
  }
  if (cursor < text.length) segments.push({ type: "text", value: text.slice(cursor) });
  return segments.length ? segments : [{ type: "text", value: text }];
}

export type ConversationLike = {
  id: string;
  name: string | null;
  pinned?: boolean | null;
  folder?: string | null;
  lastMessageAt?: string | null;
  unreadCount?: number | null;
  participants?: readonly { name: string; username: string | null; nickname?: string | null }[];
};

/** Pinned first, then most recent activity. Stable for equal times. */
export function sortConversations<T extends ConversationLike>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const pinnedDiff = Number(b.pinned ?? false) - Number(a.pinned ?? false);
    if (pinnedDiff !== 0) return pinnedDiff;
    const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return timeB - timeA;
  });
}

/** Local search over conversation and participant names/usernames. */
export function filterConversations<T extends ConversationLike>(
  items: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter((item) => {
    if (item.name?.toLowerCase().includes(needle)) return true;
    return (item.participants ?? []).some(
      (person) =>
        person.name.toLowerCase().includes(needle) ||
        person.username?.toLowerCase().includes(needle) ||
        person.nickname?.toLowerCase().includes(needle),
    );
  });
}

/** Distinct custom folder names present in the list, sorted. */
export function conversationFolders(items: readonly ConversationLike[]): string[] {
  const folders = new Set<string>();
  for (const item of items) {
    const folder = item.folder?.trim();
    if (folder) folders.add(folder);
  }
  return [...folders].sort((a, b) => a.localeCompare(b));
}

export function totalUnread(items: readonly ConversationLike[]): number {
  return items.reduce((sum, item) => sum + Math.max(0, item.unreadCount ?? 0), 0);
}

export type PreviewKind = "text" | "photo" | "video" | "audio" | "file" | "sticker" | "poll" | "empty";

/** What the conversation list should preview for the last message. */
export function previewKind(
  lastMessage:
    | { content?: string | null; mediaType?: string | null; sticker?: string | null; poll?: unknown }
    | null
    | undefined,
): PreviewKind {
  if (!lastMessage) return "empty";
  if (lastMessage.poll) return "poll";
  if (lastMessage.sticker) return "sticker";
  switch (lastMessage.mediaType) {
    case "image":
      return "photo";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "file":
      return "file";
    default:
      return lastMessage.content?.trim() ? "text" : "empty";
  }
}

/** True when the whole message is emoji (rendered larger, like a sticker). */
export function isEmojiOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 24) return false;
  const withoutEmoji = trimmed.replace(
    /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\s]/gu,
    "",
  );
  return withoutEmoji.length === 0 && /\p{Extended_Pictographic}/u.test(trimmed);
}

export type PollOption = { text: string; votes: number };

/**
 * Normalizes poll options from the API, which may send plain strings
 * or { text, votes } / { label, count } objects.
 */
export function normalizePollOptions(
  poll: { options?: unknown; counts?: unknown } | null | undefined,
): PollOption[] {
  if (!poll || !Array.isArray(poll.options)) return [];
  const counts = Array.isArray(poll.counts) ? poll.counts : [];
  return poll.options.map((option, index) => {
    if (typeof option === "string") {
      const votes = Number(counts[index] ?? 0);
      return { text: option, votes: Number.isFinite(votes) ? votes : 0 };
    }
    const record = (option ?? {}) as Record<string, unknown>;
    const text = String(record.text ?? record.label ?? record.option ?? "");
    const votes = Number(record.votes ?? record.count ?? record.voteCount ?? 0);
    return { text, votes: Number.isFinite(votes) ? votes : 0 };
  });
}

export function pollPercent(votes: number, totalVotes: number): number {
  if (totalVotes <= 0) return 0;
  return Math.round((votes / totalVotes) * 100);
}

/** Disappearing-message choices offered in the UI, in seconds. */
export const DISAPPEARING_OPTIONS = [
  { seconds: 0, key: "chat.disappearingOff" },
  { seconds: 3600, key: "chat.disappearHour" },
  { seconds: 86_400, key: "chat.disappearDay" },
  { seconds: 604_800, key: "chat.disappearWeek" },
] as const;

/** Mute durations offered in the UI; null means forever. */
export const MUTE_OPTIONS = [
  { hours: 1, key: "chat.muteHour" },
  { hours: 8, key: "chat.mute8Hours" },
  { hours: 24 * 7, key: "chat.muteWeek" },
  { hours: null, key: "chat.muteForever" },
] as const;

export function muteUntilIso(hours: number | null, now: Date = new Date()): string {
  if (hours === null) return new Date(now.getTime() + 100 * 365 * 24 * 3600_000).toISOString();
  return new Date(now.getTime() + hours * 3600_000).toISOString();
}

/** Media kind for an uploaded file, from its MIME type. */
export function mediaKindForType(contentType: string): "image" | "video" | "audio" | "file" {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  return "file";
}

/** Roles that moderate a conversation; mirrors packages/api lib/chat. */
export function isModeratorRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "moderator";
}

/**
 * May the viewer write here? Mirrors the API's canWriteInConversation:
 * active participants only, subscribers never, and in a channel only
 * owner/admin/moderator. A DM message request (status "request") may
 * still reply, which the API treats as accepting the request.
 */
export function canPostInConversation(
  type: string,
  role: string | null | undefined,
  status: string | null | undefined,
): boolean {
  if (type === "dm") return status === "active" || status === "request";
  if (status !== "active" || role === "subscriber") return false;
  if (type === "channel") return isModeratorRole(role);
  return role === "owner" || role === "admin" || role === "moderator" || role === "member";
}

/** Not a post draft. An old conversation-only key has no trustworthy owner. */
export function chatDraftKey(accountId: string, conversationId: string): string {
  return `incommon:chat-draft:${JSON.stringify([accountId, conversationId])}`;
}
