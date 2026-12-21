import assert from "node:assert/strict";
import test from "node:test";

import { chatRouter } from "./chat";
import { etap1Router } from "./etap1";

const seen = new Date("2026-01-02T03:04:05.000Z");
const delivered = new Date("2026-01-02T04:05:06.000Z");
const conversation = { id: "chat", type: "dm", isPublic: false, createdAt: seen };

function fixture() {
  let peerReceipts: boolean | undefined = false;
  let status = "active";
  const member = (id: string, setting?: boolean) => ({
    userId: id, conversationId: conversation.id, status: id === "viewer" ? status : "active", lastReadAt: seen,
    user: { id, name: id, username: id, image: null, chatReadReceipts: setting },
  });
  const db = {
    conversation: { findUnique: async () => conversation },
    conversationParticipant: {
      findUnique: async () => member("viewer", false),
      findMany: async ({ where }: { where: { userId?: string } }) => where.userId
        ? [{ ...member("viewer", false), conversation }]
        : [member("viewer", false), member("peer", peerReceipts)],
    },
    participantSync: { findMany: async () => ["viewer", "peer"].map(userId => ({
      userId, lastReadAt: seen, lastDeliveredAt: delivered,
    })) },
    message: { findMany: async () => [], count: async () => 0 },
  };
  const ctx = { db, session: { user: { username: "fixture_user", id: "viewer" } } } as never;
  return {
    chat: chatRouter.createCaller(ctx), sync: etap1Router.createCaller(ctx),
    setPeerReceipts(value?: boolean) { peerReceipts = value; },
    setStatus(value: string) { status = value; },
  };
}

test("conversation detail, list and reconnect snapshots honor the current receipt preference", async () => {
  const f = fixture();
  const input = { conversationId: conversation.id };
  for (const setting of [false, true, undefined]) {
    f.setPeerReceipts(setting);
    const expected = setting === true ? seen.toISOString() : null;
    const detail = await f.chat.getConversation(input);
    const list = await f.chat.listConversations();
    for (const dto of [detail, list.items[0]!]) {
      assert.ok(dto.participants);
      assert.equal(dto.participants.find(p => p.id === "peer")?.lastReadAt, expected);
      assert.equal(dto.participants.find(p => p.id === "viewer")?.lastReadAt, seen.toISOString());
      assert.ok(!JSON.stringify(dto).includes("chatReadReceipts"));
    }
    const snapshot = await f.sync.syncState(input);
    assert.deepEqual(snapshot.items.find(p => p.userId === "peer"), {
      userId: "peer", lastReadAt: expected, lastDeliveredAt: setting === true ? delivered.toISOString() : null,
    });
    assert.equal(snapshot.items.find(p => p.userId === "viewer")?.lastDeliveredAt, delivered.toISOString());
  }
});

test("pending conversation requests expose no peer receipt and cannot open the sync snapshot", async () => {
  const f = fixture();
  const input = { conversationId: conversation.id };
  f.setStatus("request");
  f.setPeerReceipts(true);
  const detail = await f.chat.getConversation(input);
  assert.ok(detail.participants);
  assert.equal(detail.participants.find(p => p.id === "peer")?.lastReadAt, null);
  await assert.rejects(f.sync.syncState(input), { code: "FORBIDDEN" });
});
