import assert from "node:assert/strict";
import { test } from "node:test";
import { accountRouter } from "./account";

function fixture(initial: string) {
  let pref = initial;
  const updates: unknown[] = [];
  const closes: unknown[] = [];
  const spaceCloses: unknown[] = [];
  const db = {
    user: {
      findUnique: async () => ({ suspendedUntil: null }),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, "recipient");
        return { chatWhoCanInvite: pref };
      },
      update: async ({ where, data }: { where: { id: string }; data: { chatWhoCanInvite: string } }) => {
        assert.equal(where.id, "recipient");
        updates.push(data);
        pref = data.chatWhoCanInvite;
        return { id: where.id };
      },
    },
    spaceMembership: { updateMany: async (args: unknown) => { spaceCloses.push(args); return { count: 1 }; } },
    conversationJoinRequest: { updateMany: async (args: unknown) => { closes.push(args); return { count: 1 }; } },
    $queryRaw: async (_query: TemplateStringsArray, value: string) => {
      assert.equal(value, "recipient");
      return [{ chatWhoCanInvite: pref }];
    },
    $transaction: async (fn: (tx: object) => Promise<unknown>) => fn(db),
  };
  const caller = (id: string | null = "recipient") => accountRouter.createCaller({ db, session: id ? { user: { username: "fixture_user", id } } : null } as never);
  return { caller, updates, closes, spaceCloses };
}

test("group invite settings are session-bound and reject unrecognized options", async () => {
  const { caller, updates, closes } = fixture("mutuals");
  const input = { userId: "recipient" };
  assert.deepEqual(await caller().groupInvitePreference(input), { audience: "mutuals" });
  await assert.rejects(caller(null).groupInvitePreference(input), { code: "UNAUTHORIZED" });
  await assert.rejects(caller("other").groupInvitePreference(input), { code: "FORBIDDEN" });
  await assert.rejects(caller("other").setGroupInvitePreference({ ...input, audience: "everyone" }), { code: "FORBIDDEN" });
  await assert.rejects(caller().setGroupInvitePreference({ ...input, audience: "admins" } as never), { code: "BAD_REQUEST" });
  assert.equal(updates.length + closes.length, 0);
});

test("tightening closes only the recipient's pending requests; widening and repeated saves cannot reopen them", async () => {
  const { caller, updates, closes, spaceCloses } = fixture("everyone");
  const api = caller();
  for (const audience of ["everyone", "mutuals", "mutuals", "nobody", "everyone"] as const) {
    assert.deepEqual(await api.setGroupInvitePreference({ userId: "recipient", audience }), { audience });
    assert.deepEqual(await api.groupInvitePreference({ userId: "recipient" }), { audience });
  }
  assert.equal(updates.length, 3);
  assert.deepEqual(spaceCloses, Array(2).fill({ where: { userId: "recipient", status: "pending" }, data: { status: "closed", role: "member" } }));
  assert.deepEqual(closes, Array(2).fill({ where: { recipientId: "recipient", status: "pending" }, data: { status: "closed" } }));
});

test("unknown stored group invite preferences do not appear permissive", async () => {
  const { caller } = fixture("unknown");
  assert.deepEqual(await caller().groupInvitePreference({ userId: "recipient" }), { audience: "nobody" });
});
