import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canReceiveCall,
  canUseEveryone,
  canWriteInConversation,
  containsEveryone,
  createChannelViewDeduper,
  countUnread,
  disappearingExpiresAt,
  dmNeedsRequest,
  isMessageVisible,
  isSpaceConversationVisible,
  isMuted,
  pushRecipientIds,
  tallyPollVotes,
} from "./chat";
import { publish, subscribe, subscriberCount } from "./realtime";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/chat.test.ts

test("channel write access: only owner/admin/moderator post", () => {
  for (const role of ["owner", "admin", "moderator"]) {
    assert.equal(canWriteInConversation("channel", role, "active"), true, role);
  }
  for (const role of ["member", "subscriber"]) {
    assert.equal(canWriteInConversation("channel", role, "active"), false, role);
  }
});

test("dm/group write access: members write, subscribers and non-active never do", () => {
  for (const type of ["dm", "group"]) {
    assert.equal(canWriteInConversation(type, "member", "active"), true);
    assert.equal(canWriteInConversation(type, "owner", "active"), true);
    assert.equal(canWriteInConversation(type, "subscriber", "active"), false);
    for (const status of ["request", "invited", "left", "removed"]) {
      assert.equal(canWriteInConversation(type, "member", status), false, status);
      assert.equal(canWriteInConversation("channel", "owner", status), false, status);
    }
  }
  assert.equal(canWriteInConversation("group", null, "active"), false);
  assert.equal(canWriteInConversation("group", undefined, undefined), false);
});

test("@everyone is moderators-only and detected as a standalone mention", () => {
  assert.equal(canUseEveryone("owner"), true);
  assert.equal(canUseEveryone("admin"), true);
  assert.equal(canUseEveryone("moderator"), true);
  assert.equal(canUseEveryone("member"), false);
  assert.equal(canUseEveryone("subscriber"), false);
  assert.equal(canUseEveryone(null), false);

  assert.equal(containsEveryone("@everyone look"), true);
  assert.equal(containsEveryone("hey @Everyone"), true);
  assert.equal(containsEveryone("mail me@example.com"), false);
  assert.equal(containsEveryone("@everyoneelse"), false);
  assert.equal(containsEveryone(null), false);
  assert.equal(containsEveryone(""), false);
});

test("dmNeedsRequest: privacy setting and private accounts", () => {
  const base = { recipientIsPrivate: false, senderFollowsRecipient: false, recipientFollowsSender: false };
  // everyone + public account: direct.
  assert.equal(dmNeedsRequest({ ...base, chatWhoCanMessage: "everyone" }), false);
  assert.equal(dmNeedsRequest({ ...base, chatWhoCanMessage: null }), false);
  // everyone + private account: request unless the sender follows them.
  assert.equal(dmNeedsRequest({ ...base, recipientIsPrivate: true, chatWhoCanMessage: "everyone" }), true);
  assert.equal(
    dmNeedsRequest({ ...base, recipientIsPrivate: true, senderFollowsRecipient: true, chatWhoCanMessage: "everyone" }),
    false,
  );
  // following: direct only when the recipient follows the sender.
  assert.equal(dmNeedsRequest({ ...base, chatWhoCanMessage: "following" }), true);
  assert.equal(dmNeedsRequest({ ...base, recipientFollowsSender: true, chatWhoCanMessage: "following" }), false);
  // nobody: always a request, even for mutuals.
  assert.equal(
    dmNeedsRequest({ recipientIsPrivate: false, senderFollowsRecipient: true, recipientFollowsSender: true, chatWhoCanMessage: "nobody" }),
    true,
  );
});

test("canReceiveCall mirrors the who-can-call setting", () => {
  assert.equal(canReceiveCall({ chatWhoCanCall: "everyone", calleeFollowsCaller: false }), true);
  assert.equal(canReceiveCall({ chatWhoCanCall: null, calleeFollowsCaller: false }), true);
  assert.equal(canReceiveCall({ chatWhoCanCall: "following", calleeFollowsCaller: true }), true);
  assert.equal(canReceiveCall({ chatWhoCanCall: "following", calleeFollowsCaller: false }), false);
  assert.equal(canReceiveCall({ chatWhoCanCall: "nobody", calleeFollowsCaller: true }), false);
});

test("scheduled messages are author-only until due; expired vanish for all", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const scheduled = { senderId: "a", scheduledAt: new Date("2026-12-14T13:00:00Z") };
  assert.equal(isMessageVisible(scheduled, "a", now), true);
  assert.equal(isMessageVisible(scheduled, "b", now), false);
  assert.equal(isMessageVisible(scheduled, "b", new Date("2026-12-14T13:00:00Z")), true);

  const disappearing = { senderId: "a", expiresAt: new Date("2026-12-14T12:00:30Z") };
  assert.equal(isMessageVisible(disappearing, "b", now), true);
  assert.equal(isMessageVisible(disappearing, "a", new Date("2026-12-14T12:00:30Z")), false);
  assert.equal(isMessageVisible(disappearing, "b", new Date("2026-12-14T12:01:00Z")), false);

  assert.equal(isMessageVisible({ senderId: "a" }, "b", now), true);
  // ISO strings from JSON are accepted too.
  assert.equal(isMessageVisible({ senderId: "a", expiresAt: "2026-12-14T11:00:00Z" }, "a", now), false);
});

test("disappearingExpiresAt: only positive finite seconds expire", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  assert.equal(disappearingExpiresAt(now, 60)?.toISOString(), "2026-12-14T12:01:00.000Z");
  assert.equal(disappearingExpiresAt(now, null), null);
  assert.equal(disappearingExpiresAt(now, undefined), null);
  assert.equal(disappearingExpiresAt(now, 0), null);
  assert.equal(disappearingExpiresAt(now, -5), null);
  assert.equal(disappearingExpiresAt(now, Number.NaN), null);
});

test("countUnread skips own, deleted, scheduled, expired and already-read", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const at = (iso: string) => new Date(iso);
  const messages = [
    { senderId: "b", createdAt: at("2026-12-14T11:00:00Z") }, // read already
    { senderId: "b", createdAt: at("2026-12-14T11:30:00Z") }, // unread
    { senderId: "me", createdAt: at("2026-12-14T11:31:00Z") }, // own
    { senderId: "b", createdAt: at("2026-12-14T11:32:00Z"), deletedAt: at("2026-12-14T11:33:00Z") },
    { senderId: "b", createdAt: at("2026-12-14T11:34:00Z"), scheduledAt: at("2026-12-14T13:00:00Z") },
    { senderId: "b", createdAt: at("2026-12-14T11:35:00Z"), expiresAt: at("2026-12-14T11:36:00Z") },
    { senderId: "c", createdAt: at("2026-12-14T11:40:00Z") }, // unread
  ];
  assert.equal(countUnread(messages, "me", at("2026-12-14T11:15:00Z"), now), 2);
  assert.equal(countUnread(messages, "me", null, now), 3);
  assert.equal(countUnread(messages, "me", at("2026-12-14T12:00:00Z"), now), 0);
});

test("isMuted and tallyPollVotes", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  assert.equal(isMuted(new Date("2026-12-14T13:00:00Z"), now), true);
  assert.equal(isMuted(new Date("2026-12-14T11:00:00Z"), now), false);
  assert.equal(isMuted(null, now), false);

  assert.deepEqual(tallyPollVotes({ a: 0, b: 1, c: 1, me: 1, bad: 9, worse: "x" }, 2, "me"), {
    counts: [1, 3],
    total: 4,
    myVote: 1,
  });
  assert.deepEqual(tallyPollVotes(null, 3, "me"), { counts: [0, 0, 0], total: 0, myVote: null });
});

test("realtime bus delivers to subscribers and unsubscribes cleanly", () => {
  const seen: string[] = [];
  const unsubA = subscribe("u1", (event) => seen.push(`a:${event.type}`));
  const unsubB = subscribe("u1", () => {
    throw new Error("dead socket");
  });
  subscribe("u2", (event) => seen.push(`c:${event.type}`));
  assert.equal(subscriberCount("u1"), 2);
  // A throwing listener must not break publish or other listeners.
  publish(["u1", "u1", "u3"], { type: "typing", conversationId: "c1" });
  assert.deepEqual(seen, ["a:typing"]);
  publish(["u2"], { type: "message" });
  assert.deepEqual(seen, ["a:typing", "c:message"]);
  unsubA();
  unsubB();
  assert.equal(subscriberCount("u1"), 0);
  publish(["u1"], { type: "typing" });
  assert.deepEqual(seen, ["a:typing", "c:message"]);
});

test("push recipients skip people who muted the conversation", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const rows = [
    { userId: "a", mutedUntil: null },
    { userId: "b", mutedUntil: new Date("2026-12-14T13:00:00Z") },
    { userId: "c", mutedUntil: new Date("2026-12-14T11:00:00Z") },
  ];
  assert.deepEqual(pushRecipientIds(rows, now), ["a", "c"]);
});

test("space listing hides private groups from non-members", () => {
  assert.equal(isSpaceConversationVisible({ type: "group", isPublic: false }, false), false);
  assert.equal(isSpaceConversationVisible({ type: "group", isPublic: true }, false), false);
  assert.equal(isSpaceConversationVisible({ type: "channel", isPublic: false }, false), false);
  assert.equal(isSpaceConversationVisible({ type: "channel", isPublic: true }, false), true);
  assert.equal(isSpaceConversationVisible({ type: "group", isPublic: false }, true), true);
});

test("channel view deduper counts once per TTL window, per key", () => {
  const shouldCount = createChannelViewDeduper({ ttlMs: 60_000 });
  assert.equal(shouldCount("u1:c1:first", 0), true);
  // Polling refetches inside the window do not inflate the counter.
  assert.equal(shouldCount("u1:c1:first", 5_000), false);
  assert.equal(shouldCount("u1:c1:first", 59_999), false);
  assert.equal(shouldCount("u1:c1:first", 60_000), true);
  // Another viewer / page counts independently.
  assert.equal(shouldCount("u2:c1:first", 5_000), true);
  assert.equal(shouldCount("u1:c1:cursor-9", 5_000), true);
});

test("channel view deduper stays bounded under many keys", () => {
  const shouldCount = createChannelViewDeduper({ ttlMs: 60_000, maxEntries: 3 });
  assert.equal(shouldCount("a", 0), true);
  assert.equal(shouldCount("b", 0), true);
  assert.equal(shouldCount("c", 0), true);
  assert.equal(shouldCount("d", 0), true);
  // Oldest entry was evicted, so it counts again instead of growing.
  assert.equal(shouldCount("a", 1_000), true);
  assert.equal(shouldCount("d", 1_000), false);
});
