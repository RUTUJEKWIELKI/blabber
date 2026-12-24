import assert from "node:assert/strict";
import { test } from "node:test";

import { beta5Router } from "./beta5";

function caller(findUnique: (input: unknown) => Promise<unknown>) {
  return beta5Router.createCaller({
    db: { user: { findUnique: async () => null }, userPersonalization: { findUnique } },
    session: { user: { id: "reader", username: "fixture_reader" } },
  } as never);
}

test("a missing personalization row uses first-run defaults for the signed-in account", async () => {
  const api = caller(async input => {
    assert.deepEqual(input, { where: { userId: "reader" } });
    return null;
  });
  const result = await api.personalization();
  assert.deepEqual(result.theme, {});
  assert.equal(result.defaultPage, "home");
  assert.equal(result.updatedAt, null);
});

test("a failed personalization read must not return writable default values", async () => {
  const api = caller(async () => { throw new Error("database unavailable"); });
  await assert.rejects(api.personalization(), { code: "INTERNAL_SERVER_ERROR" });
});
