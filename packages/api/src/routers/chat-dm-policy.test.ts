import assert from "node:assert/strict";
import { test } from "node:test";

import { initRealtimeRedis } from "../lib/realtime";
import { chatRouter } from "./chat";

// Keep the router fixture in-process even on runners configured with Redis.
initRealtimeRedis({});

type Block = { blockerId: string; blockedId: string };

function fixture(options: {
  block?: Block;
  peerStatuses?: string[];
  sent?: number;
  type?: "dm" | "group";
  myStatus?: string;
} = {}) {
  const writes: string[] = [];
  const signals: unknown[] = [];
  const conversation = { id: "thread", type: options.type ?? "dm" };
  const existing = {
    id: "original", conversation, conversationId: conversation.id, senderId: "self",
    createdAt: new Date(), content: "Original", poll: { question: "Test?", options: ["Yes", "No"] },
  };
  const peers = (options.peerStatuses ?? ["active"]).map((status, i) => ({
    userId: i ? "extra" : "peer", status, mutedUntil: new Date("2100-01-01"),
  }));
  const db = {
    $transaction: (write: (tx: unknown) => Promise<unknown>): Promise<unknown> => write(db),
    $queryRaw: async () => [{ value: 1 }],
    $executeRaw: async () => writes.push("edit"),
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    conversation: { findUnique: async () => conversation, updateMany: async () => ({ count: 1 }) },
    conversationParticipant: {
      findUnique: async () => ({ role: "member", status: options.myStatus ?? "active" }),
      findMany: async () => peers,
      update: async () => writes.push("accept"),
    },
    blockedUser: {
      findFirst: async ({ where }: { where: { OR: Block[] } }) =>
        where.OR.find((row) => row.blockerId === options.block?.blockerId &&
          row.blockedId === options.block?.blockedId) ?? null,
    },
    message: {
      findUnique: async () => existing,
      count: async () => options.sent ?? 0,
      create: async () => { writes.push("new"); return { ...existing, id: "new" }; },
      update: async () => writes.push("edit"),
    },
    messageReaction: {
      findUnique: async () => null,
      create: async () => writes.push("react"),
    },
    callLog: {
      findUnique: async () => ({
        id: "call", callerId: "self", calleeId: conversation.type === "dm" ? "peer" : null,
        conversationId: conversation.id, status: "ringing",
      }),
      updateMany: async () => ({ count: writes.push("call") }),
    },
    callSignal: {
      create: async ({ data }: { data: { payload: unknown } }) => {
        signals.push(data.payload);
        return { id: "signal" };
      },
    },
    messageMeta: {
      findUnique: async () => null,
      findMany: async () => [],
      create: async () => undefined,
    },
  };
  const api = chatRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "self" } } } as never);
  return {
    writes,
    signals,
    react: () => api.react({ messageId: "original", emoji: "👍" }),
    vote: () => api.voteChatPoll({ messageId: "original", optionIndex: 0 }),
    pin: () => api.pinMessage({ messageId: "original", pinned: true }),
    typing: () => api.typing({ conversationId: "thread" }),
    respond: (accept: boolean) => api.respondRequest({ conversationId: "thread", accept }),
    signal: (type: "offer" | "answer" | "ice" | "screen" | "hangup" | "reject") =>
      api.signal({ callId: "call", type, payload: { note: "fixture" } }),
    send: () => api.sendMessage({ conversationId: "thread", content: "Hello" }),
    edit: () => api.editMessage({ messageId: "original", content: "Updated" }),
    forward: () => api.forwardMessage({ conversationId: "thread", messageId: "original" }),
  };
}

for (const block of [
  { blockerId: "self", blockedId: "peer" },
  { blockerId: "peer", blockedId: "self" },
]) {
  test("DM writes honor blocks by " + block.blockerId, async () => {
    const f = fixture({ block });
    for (const action of [f.send, f.edit, f.forward, f.react, f.vote, f.pin, f.typing]) {
      await assert.rejects(action(), { code: "FORBIDDEN", message: "You cannot message this person" });
    }
    for (const type of ["offer", "answer", "ice", "screen"] as const) {
      await assert.rejects(f.signal(type), { code: "FORBIDDEN" });
    }
    assert.deepEqual(f.signals, []);
    assert.deepEqual(f.writes, []);
  });
}

test("a blocked DM request stays pending", async () => {
  const f = fixture({ myStatus: "request", block: { blockerId: "peer", blockedId: "self" } });
  await assert.rejects(f.send(), { code: "FORBIDDEN" });
  await assert.rejects(f.respond(true), { code: "FORBIDDEN" });
  assert.deepEqual(f.writes, []);
  assert.deepEqual(await f.respond(false), { accepted: false });
  assert.equal(f.writes.length, 1);
});

test("an existing DM needs exactly one eligible peer", async () => {
  for (const peerStatuses of [[], ["left"], ["removed"], ["invited"], ["active", "active"]]) {
    const f = fixture({ peerStatuses });
    await assert.rejects(f.send(), { code: "FORBIDDEN" });
    assert.deepEqual(f.writes, []);
  }
});

test("new messages and forwards share the pending request budget", async () => {
  const f = fixture({ peerStatuses: ["request"], sent: 1 });
  for (const action of [f.send, f.forward]) {
    await assert.rejects(action(), { code: "FORBIDDEN", message: "Wait for them to accept your message request" });
  }
  assert.deepEqual(f.writes, []);
  const first = fixture({ peerStatuses: ["request"] });
  await first.send();
  assert.deepEqual(first.writes, ["new"]);
});

test("unblocked DMs allow normal sends, edits and forwards", async () => {
  const f = fixture();
  await f.send();
  await f.edit();
  await f.forward();
  assert.deepEqual(f.writes, ["new", "edit", "new"]);
});

test("group writes still follow group permissions, not DM peer policy", async () => {
  const f = fixture({ type: "group", peerStatuses: ["active", "active"] });
  await f.send();
  await f.edit();
  await f.forward();
  assert.deepEqual(f.writes, ["new", "edit", "new"]);
});

test("an unblocked request can be accepted", async () => {
  const f = fixture({ myStatus: "request" });
  assert.deepEqual(await f.respond(true), { accepted: true });
});

test("secondary interactions require an accepted DM but leave active DMs usable", async () => {
  const pending = fixture({ peerStatuses: ["request"] });
  for (const action of [pending.react, pending.vote, pending.pin, pending.typing]) {
    await assert.rejects(action(), { code: "FORBIDDEN" });
  }
  assert.deepEqual(pending.writes, []);
  const f = fixture();
  for (const action of [f.react, f.vote, f.pin, f.typing]) await action();
  await f.signal("offer");
  assert.deepEqual(f.writes, ["react", "edit", "edit"]);
  assert.deepEqual(f.signals, [{ note: "fixture" }]);
});

test("direct call cleanup works after a block without delivering custom data", async () => {
  for (const type of ["hangup", "reject"] as const) {
    const f = fixture({ block: { blockerId: "peer", blockedId: "self" } });
    await f.signal(type);
    assert.deepEqual(f.writes, ["call"]);
    assert.deepEqual(f.signals, [{}]);
  }
});

test("group interaction permissions remain independent of DM blocks", async () => {
  const group = fixture({ type: "group", block: { blockerId: "peer", blockedId: "self" } });
  await group.react();
  await group.vote();
  await group.typing();
  await group.signal("offer");
  await assert.rejects(group.pin(), { code: "FORBIDDEN", message: "Only moderators can pin messages" });
  assert.deepEqual(group.writes, ["react", "edit"]);
  assert.deepEqual(group.signals, [{ note: "fixture" }]);
});
