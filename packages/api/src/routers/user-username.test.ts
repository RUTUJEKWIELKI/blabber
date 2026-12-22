import assert from "node:assert/strict";
import { test } from "node:test";

import { userRouter } from "./user";

function fixture(initial: [string, string | null][]) {
  const handles = new Map(initial);
  let profileWrites = 0;
  const db = { user: {
    findUnique: async ({ where, select }: { where: { id: string }; select: Record<string, boolean> }) => {
      if (select.suspendedUntil) return { suspendedUntil: null };
      assert.deepEqual(select, { id: true, username: true });
      return handles.has(where.id) ? { id: where.id, username: handles.get(where.id) } : null;
    },
    updateMany: async ({ where, data }: { where: { id: string; username: string | null }; data: { username: string } }) => {
      if (handles.get(where.id) !== where.username) return { count: 0 };
      if ([...handles.values()].includes(data.username)) throw Object.assign(new Error(), { code: "P2002" });
      handles.set(where.id, data.username);
      return { count: 1 };
    },
    update: async ({ where, data }: { where: { id: string }; data: { username?: string } }) => {
      profileWrites += 1;
      if (data.username !== undefined) handles.set(where.id, data.username);
      return {
        id: where.id, name: "Fixture", email: "fixture@example.test", image: null,
        username: handles.get(where.id) ?? null, dateOfBirth: null, gender: null,
        phoneNumber: null, country: null, city: null, website: null,
        isBusiness: false, verified: false, bio: null, createdAt: new Date(),
        _count: { posts: 0, followers: 0, following: 0 },
      };
    },
  } };
  const caller = (id: string | null) => userRouter.createCaller({ db, session: id ? { user: { username: "fixture_user", id } } : null } as never);
  return { caller, handles, writes: () => profileWrites };
}

test("first claims are private, session-bound, normalized, and safe to retry after losing a response", async () => {
  const { caller, handles } = fixture([["legacy", null], ["other", null]]);
  const api = caller("legacy");
  await assert.rejects(caller(null).myUsername(), { code: "UNAUTHORIZED" });
  await assert.rejects(caller(null).claimMyUsername({ expectedUserId: "legacy", username: "new_1" }), { code: "UNAUTHORIZED" });
  await assert.rejects(caller("other").claimMyUsername({ expectedUserId: "legacy", username: "wrong" }), { code: "PRECONDITION_FAILED" });
  assert.equal(handles.get("other"), null);
  assert.deepEqual(await api.myUsername(), { id: "legacy", username: null });
  const result = await api.claimMyUsername({ expectedUserId: "legacy", username: "  New_1  " });
  assert.deepEqual(result, { id: "legacy", username: "new_1" });
  assert.deepEqual(await api.claimMyUsername({ expectedUserId: "legacy", username: "different" }), result);
  await assert.rejects(caller("other").claimMyUsername({ expectedUserId: "other", username: "NEW_1" }),
    { code: "CONFLICT", message: "That username is already taken" });
});

test("concurrent tabs receive one authoritative handle and cannot silently overwrite it", async () => {
  const { caller, handles } = fixture([["tabs", "  "]]);
  const api = caller("tabs");
  const results = await Promise.all(["first", "second"].map(username =>
    api.claimMyUsername({ expectedUserId: "tabs", username })));
  assert.deepEqual(results[0], results[1]);
  assert.ok(["first", "second"].includes(handles.get("tabs")!));
});

test("normal profile editing rejects clearing or truncating a handle before writing", async () => {
  const { caller, writes } = fixture([["existing", "retained"]]);
  for (const username of [null, "", "  ", "ab", "a".repeat(21), "abc!", "foK"]) {
    await assert.rejects(caller("existing").updateProfile({ username } as never), { code: "BAD_REQUEST" });
  }
  assert.equal(writes(), 0);
});

test("a non-canonical legacy handle is normalized by claiming, not treated as claimed", async () => {
  const { caller, handles } = fixture([["legacy", " Alex_1 "], ["other", "taken_1"]]);
  assert.deepEqual(await caller("legacy").myUsername(), { id: "legacy", username: " Alex_1 " });
  // Claiming the canonical form of the same handle normalizes the row.
  assert.deepEqual(
    await caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "alex_1" }),
    { id: "legacy", username: "alex_1" });
  assert.equal(handles.get("legacy"), "alex_1");

  const conflict = fixture([["legacy", " Taken_1 "], ["other", "taken_1"]]);
  await assert.rejects(
    conflict.caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "taken_1" }),
    { code: "CONFLICT" });
  assert.equal(conflict.handles.get("legacy"), " Taken_1 ");
  // Picking a different free name works from the same legacy state.
  assert.deepEqual(
    await conflict.caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "fresh_1" }),
    { id: "legacy", username: "fresh_1" });
});

test("reserved handles cannot be claimed, in any case or spacing", async () => {
  const { caller, handles } = fixture([["legacy", null]]);
  for (const username of ["admin", " Admin ", "SUPPORT", "incommon", "blabber", "settings"]) {
    await assert.rejects(
      caller("legacy").claimMyUsername({ expectedUserId: "legacy", username }),
      { code: "CONFLICT", message: "That username is reserved" });
  }
  assert.equal(handles.get("legacy"), null);
  // Ordinary names still claim fine.
  assert.deepEqual(
    await caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "ordinary_1" }),
    { id: "legacy", username: "ordinary_1" });
});

test("a legacy account holding a reserved handle is never locked out", async () => {
  // Canonical reserved handle: claim is a no-op returning the owner,
  // exactly like any claimed account (the gate/dialog see a handle).
  const canonical = fixture([["legacy", "admin"]]);
  assert.deepEqual(
    await canonical.caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "admin" }),
    { id: "legacy", username: "admin" });
  // Non-canonical legacy row may normalize its own reserved handle.
  const messy = fixture([["legacy", " Admin "]]);
  assert.deepEqual(
    await messy.caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "admin" }),
    { id: "legacy", username: "admin" });
  // But it may not switch to a different reserved handle.
  const other = fixture([["legacy", " Admin "]]);
  await assert.rejects(
    other.caller("legacy").claimMyUsername({ expectedUserId: "legacy", username: "support" }),
    { code: "CONFLICT", message: "That username is reserved" });
});

test("profile rename into a reserved handle is refused, keeping your own is not", async () => {
  const { caller, handles, writes } = fixture([["existing", "retained"], ["legacy", "admin"]]);
  await assert.rejects(caller("existing").updateProfile({ username: " Support " }),
    { code: "CONFLICT", message: "That username is reserved" });
  assert.equal(writes(), 0);
  assert.equal(handles.get("existing"), "retained");
  // The legacy owner re-submitting their own reserved handle passes the
  // reserved check and reaches the profile write.
  const kept = await caller("legacy").updateProfile({ username: "admin" });
  assert.equal(kept.username, "admin");
  assert.equal(handles.get("legacy"), "admin");
});
