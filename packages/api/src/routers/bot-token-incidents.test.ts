import assert from "node:assert/strict";
import { test } from "node:test";

import type { Context } from "../context";
import { t } from "../index";
import { accountRouter } from "./account";

test("token exposure receipts are session-owned, bounded and omit fingerprints", async () => {
  const calls: unknown[] = [];
  const createdAt = new Date("2026-12-21T12:00:00Z");
  const ctx = {
    session: { user: { username: "fixture_user", id: "owner-a" } },
    db: { botTokenIncident: { findMany: async (args: unknown) => {
      calls.push(args);
      return [{ id: "receipt", kind: "dm", source: "gitlab", reference: "alert:27", createdAt }];
    } } },
  } as unknown as Context;
  const caller = t.createCallerFactory(accountRouter)(ctx);
  await assert.rejects(() => caller.botTokenIncidents({ userId: "owner-b" }), { code: "FORBIDDEN" });
  assert.equal(calls.length, 0);
  assert.deepEqual(await caller.botTokenIncidents({ userId: "owner-a" }), {
    items: [{ id: "receipt", kind: "dm", source: "gitlab", reference: "alert:27", createdAt: createdAt.toISOString() }],
  });
  assert.deepEqual(calls, [{
    where: { ownerId: "owner-a" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 25,
    select: { id: true, kind: true, source: true, reference: true, createdAt: true },
  }]);
});
