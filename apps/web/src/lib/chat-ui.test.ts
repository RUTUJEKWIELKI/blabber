import { describe, expect, it } from "vitest";

import {
  canPostInConversation,
  conversationFolders,
  conversationTimeKind,
  dayKey,
  extractLinks,
  filterConversations,
  formatDuration,
  isModeratorRole,
  groupMessages,
  isEmojiOnly,
  linkifySegments,
  mediaKindForType,
  mergeMessages,
  muteUntilIso,
  normalizePollOptions,
  pollPercent,
  previewKind,
  sortConversations,
  totalUnread,
} from "./chat-ui";

const msg = (id: string, senderId: string, createdAt: string) => ({ id, senderId, createdAt });

describe("groupMessages", () => {
  it("groups consecutive messages from one sender within the gap", () => {
    const groups = groupMessages([
      msg("1", "a", "2026-12-14T10:00:00"),
      msg("2", "a", "2026-12-14T10:02:00"),
      msg("3", "b", "2026-12-14T10:03:00"),
      msg("4", "a", "2026-12-14T10:04:00"),
    ]);
    expect(groups.map((g) => g.messages.map((m) => m.id))).toEqual([["1", "2"], ["3"], ["4"]]);
  });

  it("breaks groups after a long gap and across midnight", () => {
    const groups = groupMessages([
      msg("1", "a", "2026-12-14T23:59:00"),
      msg("2", "a", "2026-12-15T00:01:00"),
      msg("3", "a", "2026-12-15T01:00:00"),
    ]);
    expect(groups).toHaveLength(3);
    expect(groups[0]?.dayKey).toBe("2026-12-14");
    expect(groups[1]?.dayKey).toBe("2026-12-15");
  });

  it("sorts input and drops duplicate ids", () => {
    const groups = groupMessages([
      msg("2", "a", "2026-12-14T10:02:00"),
      msg("1", "a", "2026-12-14T10:00:00"),
      msg("1", "a", "2026-12-14T10:00:00"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.messages.map((m) => m.id)).toEqual(["1", "2"]);
  });
});

describe("mergeMessages", () => {
  it("merges pages ascending without duplicates", () => {
    const merged = mergeMessages([
      [msg("3", "a", "2026-12-14T10:03:00"), msg("2", "a", "2026-12-14T10:02:00")],
      [msg("2", "a", "2026-12-14T10:02:00"), msg("1", "a", "2026-12-14T10:01:00")],
    ]);
    expect(merged.map((m) => m.id)).toEqual(["1", "2", "3"]);
  });
});

describe("conversationTimeKind", () => {
  const now = new Date("2026-12-14T15:00:00");
  it("classifies today, yesterday, week and older", () => {
    expect(conversationTimeKind("2026-12-14T09:00:00", now)?.kind).toBe("today");
    expect(conversationTimeKind("2026-12-13T23:00:00", now)?.kind).toBe("yesterday");
    expect(conversationTimeKind("2026-12-10T09:00:00", now)?.kind).toBe("week");
    expect(conversationTimeKind("2026-11-01T09:00:00", now)?.kind).toBe("older");
  });
  it("returns null for missing or invalid dates", () => {
    expect(conversationTimeKind(null, now)).toBeNull();
    expect(conversationTimeKind("not-a-date", now)).toBeNull();
  });
});

describe("links", () => {
  it("extracts links, trims punctuation and deduplicates", () => {
    expect(
      extractLinks("see https://example.com/a, and (https://example.com/a) or http://x.pl/b."),
    ).toEqual(["https://example.com/a", "http://x.pl/b"]);
  });
  it("linkifies segments keeping surrounding text", () => {
    expect(linkifySegments("hi https://example.com/a! bye")).toEqual([
      { type: "text", value: "hi " },
      { type: "link", value: "https://example.com/a", href: "https://example.com/a" },
      { type: "text", value: "! bye" },
    ]);
    expect(linkifySegments("plain")).toEqual([{ type: "text", value: "plain" }]);
  });
});

describe("conversation list helpers", () => {
  const items = [
    { id: "1", name: "Work", pinned: false, folder: "Praca", lastMessageAt: "2026-12-14T10:00:00", unreadCount: 2, participants: [{ name: "Ala", username: "ala" }] },
    { id: "2", name: null, pinned: true, folder: null, lastMessageAt: "2026-12-13T10:00:00", unreadCount: 0, participants: [{ name: "Bartek", username: "bartek", nickname: "B" }] },
    { id: "3", name: "News", pinned: false, folder: "Praca", lastMessageAt: "2026-12-14T12:00:00", unreadCount: 5, participants: [] },
  ];
  it("sorts pinned first, then recent", () => {
    expect(sortConversations(items).map((i) => i.id)).toEqual(["2", "3", "1"]);
  });
  it("filters by name, participant and nickname", () => {
    expect(filterConversations(items, "work").map((i) => i.id)).toEqual(["1"]);
    expect(filterConversations(items, "BARTEK").map((i) => i.id)).toEqual(["2"]);
    expect(filterConversations(items, "")).toHaveLength(3);
  });
  it("collects folders and unread totals", () => {
    expect(conversationFolders(items)).toEqual(["Praca"]);
    expect(totalUnread(items)).toBe(7);
  });
});

describe("previewKind", () => {
  it("maps media, sticker, poll and empty", () => {
    expect(previewKind(null)).toBe("empty");
    expect(previewKind({ content: "hi" })).toBe("text");
    expect(previewKind({ mediaType: "image" })).toBe("photo");
    expect(previewKind({ mediaType: "audio" })).toBe("audio");
    expect(previewKind({ mediaType: "file" })).toBe("file");
    expect(previewKind({ sticker: "🎉" })).toBe("sticker");
    expect(previewKind({ poll: { question: "?" } })).toBe("poll");
    expect(previewKind({ content: "  " })).toBe("empty");
  });
});

describe("misc helpers", () => {
  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(3661)).toBe("1:01:01");
    expect(formatDuration(-5)).toBe("0:00");
  });
  it("detects emoji-only messages", () => {
    expect(isEmojiOnly("🎉🎉")).toBe(true);
    expect(isEmojiOnly("hi 🎉")).toBe(false);
    expect(isEmojiOnly("")).toBe(false);
  });
  it("normalizes poll options in both shapes", () => {
    expect(normalizePollOptions({ options: ["A", "B"] })).toEqual([
      { text: "A", votes: 0 },
      { text: "B", votes: 0 },
    ]);
    expect(normalizePollOptions({ options: [{ text: "A", votes: 3 }, { label: "B", count: 1 }] })).toEqual([
      { text: "A", votes: 3 },
      { text: "B", votes: 1 },
    ]);
    expect(normalizePollOptions({ options: ["A", "B"], counts: [2, 5] })).toEqual([
      { text: "A", votes: 2 },
      { text: "B", votes: 5 },
    ]);
    expect(normalizePollOptions(null)).toEqual([]);
    expect(pollPercent(1, 4)).toBe(25);
    expect(pollPercent(1, 0)).toBe(0);
  });
  it("computes mute deadlines and media kinds", () => {
    const now = new Date("2026-12-14T10:00:00Z");
    expect(muteUntilIso(1, now)).toBe("2026-12-14T11:00:00.000Z");
    expect(new Date(muteUntilIso(null, now)).getFullYear()).toBeGreaterThan(2100);
    expect(mediaKindForType("image/png")).toBe("image");
    expect(mediaKindForType("application/pdf")).toBe("file");
  });
  it("builds day keys", () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(dayKey("nope")).toBe("");
  });
});

describe("conversation permissions (mirror of the API rules)", () => {
  it("lets channel moderators post, not only owner/admin", () => {
    for (const role of ["owner", "admin", "moderator"]) {
      expect(canPostInConversation("channel", role, "active")).toBe(true);
    }
    for (const role of ["member", "subscriber", null]) {
      expect(canPostInConversation("channel", role, "active")).toBe(false);
    }
  });
  it("blocks subscribers and non-active participants in groups", () => {
    expect(canPostInConversation("group", "member", "active")).toBe(true);
    expect(canPostInConversation("group", "subscriber", "active")).toBe(false);
    expect(canPostInConversation("group", "member", "left")).toBe(false);
    expect(canPostInConversation("group", "member", null)).toBe(false);
  });
  it("lets a DM request reply but not a removed participant", () => {
    expect(canPostInConversation("dm", "member", "request")).toBe(true);
    expect(canPostInConversation("dm", "member", "removed")).toBe(false);
  });
  it("recognizes moderator roles", () => {
    expect(isModeratorRole("moderator")).toBe(true);
    expect(isModeratorRole("member")).toBe(false);
    expect(isModeratorRole(null)).toBe(false);
  });
});
