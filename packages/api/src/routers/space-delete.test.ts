import assert from "node:assert/strict";
import test from "node:test";

import { extrasRouter } from "./extras";

const input = { spaceId: "garden", confirmation: "The Garden" };
const ownerId = "garden-owner";

function fixture(userId: string | null = ownerId, storedName: string = input.confirmation) {
  type Predicate = { id: string; ownerId: string; name: string };
  const writes: Predicate[] = [];
  let row: Predicate | null = { id: input.spaceId, name: storedName, ownerId };
  const db = {
    user: { findUnique: async () => ({ suspendedUntil: userId === "suspended-space-owner" ? new Date(Date.now() + 60_000) : null }) },
    space: {
      deleteMany: async ({ where }: { where: Predicate }) => {
        writes.push(where);
        if (!row || row.id !== where.id || row.ownerId !== where.ownerId || row.name !== where.name) return { count: 0 };
        row = null;
        return { count: 1 };
      },
      findFirst: async ({ where, select }: { where: { id: string; ownerId: string }; select: { id: true; name: true } }) => {
        assert.deepEqual(select, { id: true, name: true });
        return row && row.id === where.id && row.ownerId === where.ownerId
          ? { id: row.id, name: row.name } : null;
      },
    },
  };
  return {
    api: extrasRouter.createCaller({ db, session: userId ? { user: { id: userId, username: "garden_owner" } } : null } as never),
    writes, read: () => row,
  };
}

test("deletion requires an active session and the current space owner's exact confirmation", async () => {
  for (const [userId, code] of [[null, "UNAUTHORIZED"], ["suspended-space-owner", "FORBIDDEN"]] as const) {
    const { api, writes } = fixture(userId);
    await assert.rejects(api.deleteSpace(input), { code });
    assert.equal(writes.length, 0);
  }
  const guest = fixture("discussion-admin");
  await assert.rejects(guest.api.deleteSpace(input), { code: "NOT_FOUND" });
  assert.ok(guest.read());
  const { api, read, writes } = fixture();
  for (const value of ["the garden", " The Garden", "The Garden "]) {
    await assert.rejects(api.deleteSpace({ ...input, confirmation: value }), { code: "BAD_REQUEST" });
    assert.ok(read());
  }
  assert.deepEqual(await api.deleteSpace(input), { ok: true });
  assert.deepEqual(writes.at(-1), { id: input.spaceId, ownerId, name: input.confirmation });
  assert.equal(read(), null);
  await assert.rejects(api.deleteSpace(input), { code: "NOT_FOUND" });
});

test("malformed confirmations cannot reach the database", async () => {
  const { api, writes } = fixture();
  for (const bad of [{ ...input, confirmation: "" }, { ...input, confirmation: "x".repeat(81) },
    { ...input, spaceId: "" }, { ...input, spaceId: "x\0" }, { ...input, confirmation: "name\0" },
    { ...input, ownerId: "extra-field" }]) {
    await assert.rejects(api.deleteSpace(bad), { code: "BAD_REQUEST" });
  }
  assert.equal(writes.length, 0);
});

test("confirmation matches across Unicode normalizations, guarded by the stored name", async () => {
  const nfd = "Cafe\u0301"; // stored decomposed
  const nfc = "Caf\u00e9"; // typed composed
  const { api, read, writes } = fixture(ownerId, nfd);
  await assert.rejects(api.deleteSpace({ spaceId: input.spaceId, confirmation: "Cafe" }),
    { code: "BAD_REQUEST" });
  assert.ok(read());
  assert.deepEqual(await api.deleteSpace({ spaceId: input.spaceId, confirmation: nfc }), { ok: true });
  // The write itself is still guarded by the exact stored (NFD) name.
  assert.deepEqual(writes.at(-1), { id: input.spaceId, ownerId, name: nfd });
  assert.equal(read(), null);

  const reverse = fixture(ownerId, nfc);
  assert.deepEqual(
    await reverse.api.deleteSpace({ spaceId: input.spaceId, confirmation: nfd }), { ok: true });
  assert.deepEqual(reverse.writes.at(-1), { id: input.spaceId, ownerId, name: nfc });
});
