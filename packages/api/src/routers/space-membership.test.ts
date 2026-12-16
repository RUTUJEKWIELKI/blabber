import assert from "node:assert/strict";
import { test } from "node:test";

import { t } from "../index";
import { extrasRouter } from "./extras";

const space = {
  id: "makers", ownerId: "reader", name: "Makers", createdAt: new Date("2026-03-01"),
};

function directory() {
  let active = true;
  const filter = {
    type: { in: ["group", "channel"] },
    OR: [
      { type: "channel", isPublic: true },
      { participants: { some: { userId: "reader", status: "active" } } },
    ],
  };
  const db = {
    space: { findMany: async () => [space], findUnique: async () => space },
    user: {
      findMany: async () => [{ id: "reader", name: "Reader" }],
      findUnique: async () => ({ suspendedUntil: null }),
    },
    conversation: {
      groupBy: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { spaceId: { in: ["makers"] }, ...filter });
        return [{ spaceId: "makers", _count: { spaceId: active ? 2 : 1 } }];
      },
      findMany: async ({ where, take }: { where: unknown; take: number }) => {
        assert.deepEqual(where, { spaceId: "makers", ...filter });
        assert.equal(take, 100);
        return [
          { id: "open", type: "channel", isPublic: true },
          // The member can leave after the bounded conversation query.
          { id: "club", type: "group", isPublic: false },
        ];
      },
    },
    conversationParticipant: {
      findMany: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { conversationId: { in: ["open", "club"] }, userId: "reader", status: "active" });
        return active ? [{ conversationId: "club" }] : [];
      },
      groupBy: async ({ where }: { where: { status: string; conversationId: { in: string[] } } }) => {
        assert.equal(where.status, "active");
        assert.deepEqual(where.conversationId.in, active ? ["open", "club"] : ["open"]);
        return where.conversationId.in.map(conversationId => ({ conversationId, _count: { conversationId: 3 } }));
      },
    },
  };
  const api = t.createCallerFactory(extrasRouter)({ db, session: { user: { id: "reader" } } } as never);
  return { api, leave: () => { active = false; } };
}

test("space counts and membership distinguish a joined group from a public preview", async () => {
  const { api, leave } = directory();
  assert.equal((await api.listSpaces()).items[0]?.channelCount, 2);
  const detail = await api.getSpace({ id: "makers" });
  assert.equal(detail.space.mine, true);
  assert.deepEqual(detail.channels.map(({ id, joined, memberCount }: { id: string; joined: boolean; memberCount: number }) => ({ id, joined, memberCount })), [
    { id: "open", joined: false, memberCount: 3 },
    { id: "club", joined: true, memberCount: 3 },
  ]);
  leave();
  assert.equal((await api.listSpaces()).items[0]?.channelCount, 1);
  const next = await api.getSpace({ id: "makers" });
  assert.equal(next.space.channelCount, 1);
  assert.deepEqual(next.channels.map((channel: { id: string }) => channel.id), ["open"]);
});
