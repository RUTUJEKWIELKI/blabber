import assert from "node:assert/strict";
import { test } from "node:test";

import { appRouter } from "../routers/index";
import { USERNAME_EXEMPT_PATHS, usernameBlocksPath } from "./username-gate";

test("only the dialog's own procedures are exempt from the username gate", () => {
  for (const path of USERNAME_EXEMPT_PATHS) assert.equal(usernameBlocksPath(path), false, path);
  for (const path of ["post.create", "chat.sendMessage", "user.profile", "user.updateProfile",
    "admin.setVerified", "account.contentPreferences", undefined]) {
    assert.equal(usernameBlocksPath(path), true, String(path));
  }
});

test("an account without a canonical handle is gated everywhere except claim and appeal paths", async () => {
  const db = { user: {
    findUnique: async ({ select }: { select: Record<string, boolean> }) =>
      select.suspendedUntil ? { suspendedUntil: null } : { id: "legacy", username: " Alex_1 " },
  } };
  const gated = appRouter.createCaller(
    { db, session: { user: { id: "legacy", username: " Alex_1 " } } } as never);
  // Exempt: reading and claiming the handle still work.
  assert.deepEqual(await gated.user.myUsername(), { id: "legacy", username: " Alex_1 " });
  // Gated: everything else waits for the claim, with a stable cause.
  await assert.rejects(gated.user.profile({ userId: "legacy" }),
    (error: { code?: string; message?: string }) =>
      error.code === "FORBIDDEN" && error.message === "Username required");
  const noHandle = appRouter.createCaller(
    { db, session: { user: { id: "legacy" } } } as never);
  await assert.rejects(noHandle.user.profile({ userId: "legacy" }), { code: "FORBIDDEN" });
  // A canonical handle passes the gate (the handler then runs normally).
  const claimed = appRouter.createCaller(
    { db, session: { user: { id: "legacy", username: "alex_1" } } } as never);
  await assert.rejects(claimed.user.profile({ userId: "legacy" }),
    (error: { message?: string }) => error.message !== "Username required");
});
