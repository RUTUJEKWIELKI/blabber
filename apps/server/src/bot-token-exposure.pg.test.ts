import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";

import { revokeExposedToken } from "./bot-token-exposure";

test("concurrent relay retries revoke once and leave only an owner-scoped receipt", {
  skip: !process.execArgv.some(arg => arg.endsWith("/db/test/local-postgres.mjs")),
}, async (t) => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(process.env.NODE_ENV, "test");
  const db = createPrismaClient({ DATABASE_URL: url.href });
  const ownerId = randomUUID();
  const hash = () => createHash("sha256").update(randomUUID()).digest("hex");
  const first = hash(), spare = hash();
  t.after(async () => {
    await db.user.deleteMany({ where: { id: ownerId } });
    await db.$disconnect();
  });
  await db.user.create({ data: { id: ownerId, email: ownerId + "@example.test", name: "Synthetic receipt owner" } });
  await db.botToken.createMany({
    data: [first, spare].map(tokenHash => ({ ownerId, name: "Synthetic token", tokenHash,
      scopes: ["posts:read"], expiresAt: new Date(Date.now() + 60_000) })),
  });
  await Promise.all(Array.from({ length: 4 }, () =>
    revokeExposedToken(db, { fingerprint: first, source: "gitlab", reference: "alert:51" }),
  ));
  assert.equal(await db.botToken.findUnique({ where: { tokenHash: first } }), null);
  assert.ok(await db.botToken.findUnique({ where: { tokenHash: spare } }));
  const items = await db.botTokenIncident.findMany({
    where: { ownerId },
    select: { kind: true, source: true, reference: true },
  });
  assert.deepEqual(items, [{ kind: "personal", source: "gitlab", reference: "alert:51" }]);
  await db.user.delete({ where: { id: ownerId } });
  assert.equal(await db.botTokenIncident.count({ where: { ownerId } }), 0);
});
