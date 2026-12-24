import assert from "node:assert/strict";
import { test } from "node:test";

import { beta5Router } from "./beta5";

function caller(findUnique: (input: unknown) => Promise<unknown>) {
  return beta5Router.createCaller({
    db: { user: { findUnique: async () => null }, mediaPref: { findUnique } },
    session: { user: { id: "reader", username: "fixture_reader" } },
  } as never);
}

test("only a genuinely absent media preference row receives the initial defaults", async () => {
  const api = caller(async input => {
    assert.deepEqual(input, { where: { userId: "reader" } });
    return null;
  });
  assert.deepEqual(await api.mediaPrefs(), { autoplay: "muted", dataSaver: false, captions: true, videoSpeed: 1 });
});

test("an unavailable media preference store does not return writable defaults", async () => {
  const api = caller(async () => { throw new Error("database unavailable"); });
  await assert.rejects(api.mediaPrefs(), { code: "INTERNAL_SERVER_ERROR" });
});
