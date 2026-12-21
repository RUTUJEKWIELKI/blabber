import assert from "node:assert/strict";
import { test } from "node:test";

import { externalGameDestination, hasGameListingCredential } from "@blabber/auth/external-game";
import { communityGamesRouter, gameOrigins } from "./community-games";

test("game destinations are standalone HTTPS links with no credential or input forwarding", () => {
  assert.deepEqual(externalGameDestination(" HTTPS://Studio.Itch.IO:443/puzzle "), {
    url: "https://studio.itch.io/puzzle", host: "studio.itch.io",
  });
  const origins = gameOrigins({
    BETTER_AUTH_URL: "https://auth.mysite.dev", CORS_ORIGIN: "https://www.mysite.dev, https://myweb.org",
    VERCEL_URL: "selfhost-project.vercel.app",
  });
  for (const raw of [
    "/relative", "https:///host.dev", "https://@studio.itch.io/game", "https://user:password@studio.itch.io/",
    "https://studio.itch.io:444/game", "https://studio.itch.io/game?", "https://studio.itch.io/game#",
    "https://studio.itch.io/game?launch=123", "https://studio.itch.io/game#session",
    "http://studio.itch.io/game", "https://localhost/", "https://[::1]/",
    "https://127.0.0.1/", "https://2130706433/", "https://server.home.arpa/", "https://services.internal/",
    "https://incommon.rocks/", "https://games.incommon.rocks/", "https://studio.mysite.dev/",
    "https://myweb.org/", "https://api.myweb.org/", "https://selfhost-project.vercel.app/",
    "https://studio.itch.io./game", "https://intranet/", "https://bad_label.dev", "https://x.localtest.me/",
    "https://studio.itch.io/" + "a".repeat(513),
  ]) assert.equal(externalGameDestination(raw, origins), null, raw);
  const placeholder = "ibot_" + "Z".repeat(43);
  assert.ok(hasGameListingCredential("Score: " + placeholder));
  assert.equal(externalGameDestination("https://studio.itch.io/" + placeholder), null);
  assert.equal(externalGameDestination("https://studio.itch.io/i%62ot_" + "Z".repeat(43)), null);
});

test("signed-in submissions start pending and neither client input nor account badges grant approval", async () => {
  const submitted: Array<Record<string, unknown>> = [];
  const staffWrites: Array<Record<string, unknown>> = [];
  let scope: Record<string, unknown> | undefined;
  let changesAllowed = true;
  let authorId = "game-submitter";
  const date = new Date();
  const game = { id: "local-game", title: "Orbit", description: "An orbit puzzle", url: "https://studio.itch.io/orbit" };
  const db = {
    user: { findUnique: async ({ where }: { where: { id: string } }) =>
      ({ role: where.id === "game-reviewer" ? "moderator" : "user", verified: true, suspendedUntil: null }) },
    accountState: { findUnique: async () => null }, accountDeletion: { findFirst: async () => null },
    $queryRaw: async () => [],
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
    communityGame: {
      count: async () => 0, findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => { submitted.push(data); return { id: game.id }; },
      findMany: async ({ where }: { where: Record<string, unknown> }) => { scope = where; return [{ ...game, ownerId: authorId, status: "pending", createdAt: date }]; },
      findUnique: async () => ({ ...game, ownerId: authorId }),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        staffWrites.push({ where, data }); return { count: changesAllowed ? 1 : 0 };
      },
    },
    adminAuditLog: { create: async ({ data }: { data: Record<string, unknown> }) => staffWrites.push(data) },
  };
  const caller = (id: string | null) => communityGamesRouter.createCaller({ db, session: id ? { user: { id, role: "admin" } } : null } as never);
  const user = caller(authorId), moderator = caller("game-reviewer"), anon = caller(null);
  const { id, ...input } = game;
  for (const call of [() => anon.list(), () => anon.mine(), () => anon.submit(input), () => anon.queue({ status: "pending" })]) {
    await assert.rejects(call, { code: "UNAUTHORIZED" });
  }
  await assert.rejects(user.submit({ ...input, status: "approved" } as never), { code: "BAD_REQUEST" });
  await assert.rejects(user.submit({ ...input, url: "https://localhost/" }), { code: "BAD_REQUEST" });
  await assert.rejects(user.submit({ ...input, description: "ibdm_" + "Z".repeat(64) }), { code: "BAD_REQUEST" });
  await assert.rejects(user.submit({ ...input, description: "a".repeat(321) }), { code: "BAD_REQUEST" });
  await assert.rejects(user.queue({ status: "pending" }), { code: "FORBIDDEN" });
  await assert.rejects(user.review({ id, decision: "approve" }), { code: "FORBIDDEN" });
  assert.equal(submitted.length, 0);
  assert.deepEqual(await user.submit(input), { id, status: "pending" });
  assert.deepEqual(submitted, [{ ...input, ownerId: authorId }]);
  assert.deepEqual((await user.mine()).items[0], { ...game, host: "studio.itch.io", status: "pending", createdAt: date.toISOString() });
  assert.equal(scope?.ownerId, authorId);
  assert.equal((await moderator.queue({ status: "pending" })).items[0]?.ownerId, authorId);
  authorId = "game-reviewer";
  await assert.rejects(moderator.review({ id, decision: "approve" }), { code: "FORBIDDEN" });
  assert.equal(staffWrites.length, 0);
  authorId = "game-submitter";
  assert.deepEqual(await moderator.review({ id, decision: "approve" }), { id, status: "approved" });
  assert.deepEqual(staffWrites[0], { where: { id, status: "pending" }, data: { status: "approved", publishedUrl: game.url } });
  assert.equal(staffWrites[1]?.action, "communityGame.approve");
  changesAllowed = false;
  await assert.rejects(moderator.review({ id, decision: "reject" }), { code: "CONFLICT" });
  await assert.rejects(user.withdraw({ id }), { code: "CONFLICT" });
  assert.deepEqual(staffWrites.at(-1), { where: { id, ownerId: authorId, status: { in: ["pending", "approved"] } }, data: { status: "withdrawn", publishedUrl: null } });
});
