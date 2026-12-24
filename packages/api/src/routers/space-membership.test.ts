import assert from "node:assert/strict";
import { test } from "node:test";

import { t } from "../index";
import { extrasRouter } from "./extras";

const space = {
  id: "makers", ownerId: "reader", name: "Makers", createdAt: new Date("2026-03-01"),
};

const requiredHost = { userId: "reader", status: "active", role: { in: ["owner", "admin"] } };

function directory() {
  let admin = true;
  let active = true;
  const filter = {
    type: { in: ["group", "channel"] },
    OR: [
      { type: "channel", isPublic: true },
      { participants: { some: { userId: "reader", status: "active" } } },
    ],
  };
  const db = {
    $queryRaw: async (sql: TemplateStringsArray) => sql.join("").includes("AS role") ? [{ role: "owner" }] : [space],
    space: { findMany: async () => [space], findUnique: async () => ({ ...space, rules: "Be helpful.", pinnedConversationId: "club" }) },
    user: {
      findMany: async () => [{ id: "reader", name: "Reader" }],
      findUnique: async () => ({ suspendedUntil: null }),
    },
    conversation: {
      groupBy: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { spaceId: { in: ["makers"] }, ...filter });
        return [{ spaceId: "makers", _count: { spaceId: active ? 2 : 1 } }];
      },
      findMany: async ({ where, take, select }: { where: unknown; take: number; select: { participants: unknown } }) => {
        assert.deepEqual(where, { spaceId: "makers", ...filter });
        assert.deepEqual(select.participants, { where: requiredHost, select: { userId: true }, take: 1 });
        assert.equal(take, 100);
        return [
          { id: "open", type: "channel", isPublic: true, participants: [] },
          // The member can leave after the bounded conversation query.
          { id: "club", type: "group", isPublic: false, participants: admin ? [{ userId: "reader" }] : [] },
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
  const api = t.createCallerFactory(extrasRouter)({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never);
  return { api, demote: () => { admin = false; }, leave: () => { active = false; } };
}

test("space counts and membership distinguish a joined group from a public preview", async () => {
  const { api, leave } = directory();
  assert.equal((await api.listSpaces()).items[0]?.channelCount, 2);
  const detail = await api.getSpace({ id: "makers" });
  assert.equal(detail.space.mine, true);
  assert.equal(detail.space.rules, "Be helpful.");
  assert.deepEqual(detail.channels.map(({ pinned, canPin }) => [pinned, canPin]), [[false, false], [true, true]]);
  assert.deepEqual(detail.channels.map(({ id, joined, memberCount }: { id: string; joined: boolean; memberCount: number }) => ({ id, joined, memberCount })), [
    { id: "open", joined: false, memberCount: 3 },
    { id: "club", joined: true, memberCount: 3 },
  ]);
  leave();
  assert.equal((await api.listSpaces()).items[0]?.channelCount, 1);
  const next = await api.getSpace({ id: "makers" });
  assert.equal(next.space.channelCount, 1);
  assert.doesNotMatch(JSON.stringify(next), /club|pinnedConversationId/);
  assert.deepEqual(next.channels.map((channel: { id: string }) => channel.id), ["open"]);
});

test("demoting the host hides a previous pin, even when the discussion remains readable", async () => {
  const { api, demote } = directory();
  demote();
  const detail = await api.getSpace({ id: "makers" });
  assert.equal(detail.channels.length, 2);
  assert.equal(detail.channels.some(({ pinned, canPin }) => pinned || canPin), false);
  assert.equal("pinnedConversationId" in detail.space, false);
});

function guideCaller(userId = "reader") {
  const writes: unknown[] = [];
  const db = {
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    space: {
      findUnique: async () => space,
      updateMany: async ({ where, data }: {
        where: { ownerId: string; conversations?: { some: { id: string } } };
        data: unknown;
      }) => {
        const target = where.conversations?.some.id;
        assert.deepEqual(where, {
          id: "makers", ownerId: userId,
          ...(target ? { conversations: { some: {
            id: target, type: { in: ["group", "channel"] }, participants: { some: requiredHost },
          } } } : {}),
        });
        if (where.ownerId !== space.ownerId || (target && target !== "club")) return { count: 0 };
        writes.push(data);
        return { count: 1 };
      },
    },
    conversation: {
      updateMany: async ({ where, data }: { where: { id: string }; data: unknown }) => {
        assert.deepEqual(where, {
          id: where.id, type: { in: ["group", "channel"] }, spaceId: null, participants: { some: requiredHost },
        });
        if (where.id !== "unassigned") return { count: 0 };
        writes.push(data);
        return { count: 1 };
      },
    },
  };
  const api = t.createCallerFactory(extrasRouter)({ db, session: { user: { username: "fixture_user", id: userId } } } as never);
  return { api, writes };
}

test("rules and pin can be edited and cleared independently without returning the target ID", async () => {
  const { api, writes } = guideCaller();
  const pin = { action: "pin", spaceId: "makers" } as const;
  const rules = { action: "rules", spaceId: "makers" } as const;
  assert.deepEqual(await api.updateSpaceGuide({ ...pin, conversationId: "club" }), { spaceId: "makers" });
  await api.updateSpaceGuide({ ...rules, rules: "  Listen.\nBe kind. " });
  await api.updateSpaceGuide({ ...rules, rules: " " });
  await api.updateSpaceGuide({ ...pin, conversationId: null });
  assert.deepEqual(writes, [
    { pinnedConversationId: "club" }, { rules: "Listen.\nBe kind." }, { rules: null }, { pinnedConversationId: null },
  ]);
});

test("rejects malformed or mixed edits, failed role checks, out-of-space pins and non-owner writes", async () => {
  const { api, writes } = guideCaller();
  const visitor = guideCaller("visitor");
  const rules = { action: "rules", spaceId: "makers" } as const;
  const pin = { action: "pin", spaceId: "makers" } as const;
  await assert.rejects(visitor.api.updateSpaceGuide({ ...rules, rules: "Edit" }), { code: "FORBIDDEN" });
  await assert.rejects(visitor.api.updateSpaceGuide({ ...pin, conversationId: null }), { code: "FORBIDDEN" });
  await assert.rejects(api.updateSpaceGuide({ ...pin, conversationId: "other" }), { code: "FORBIDDEN" });
  const mixed = { ...rules, rules: "Edit", conversationId: "club" };
  await assert.rejects(api.updateSpaceGuide(mixed), { code: "BAD_REQUEST" });
  for (const value of ["a".repeat(2001), "a\0b"]) {
    await assert.rejects(api.updateSpaceGuide({ ...rules, rules: value }), { code: "BAD_REQUEST" });
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(visitor.writes, []);
});

test("adding a discussion requires space ownership and a free group or channel the caller administers", async () => {
  const { api, writes } = guideCaller();
  const input = { spaceId: "makers", conversationId: "unassigned" };
  await assert.rejects(guideCaller("visitor").api.addConversationToSpace(input), { code: "FORBIDDEN" });
  await assert.rejects(api.addConversationToSpace({ ...input, conversationId: "linked" }), { code: "FORBIDDEN" });
  assert.deepEqual(await api.addConversationToSpace(input), input);
  assert.deepEqual(writes, [{ spaceId: "makers" }]);
});
