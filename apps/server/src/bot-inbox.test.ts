import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";

import { newBotDMToken } from "@blabber/api/lib/bot-account";
import { botChatRouter } from "@blabber/api/routers/botChat";
import type { Database } from "@blabber/db";
import Fastify from "fastify";

import { registerBotInbox } from "./bot-inbox";

// Keep CI tests local to the node:test process, even on Redis-enabled runners.
delete process.env.REDIS_URL;

const inbox = "/api/bots/v1/inbox";
function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  const { token, data } = newBotDMToken();
  const row = { ...data, id: randomUUID(), ownerId: randomUUID(), enabled: true };
  const bot = { authorization: "Bearer " + token };
  const owner = { role: "admin", isPrivate: false, suspendedUntil: null };
  let writes = 0;
  let checks = 0;
  let authLookups = 0;
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    user: { findUnique: async () => owner },
    accountState: { findUnique: async () => null },
    accountDeletion: { findFirst: async () => null },
    blockedUser: { findFirst: async () => null },
    botAccount: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        authLookups++;
        return where.tokenHash === data.tokenHash ? row : null;
      },
      findFirst: async ({ where }: { where: { id: string; tokenId?: string; ownerId?: string } }) => {
        checks++;
        assert.equal(where.id, row.id);
        if (where.tokenId) {
          assert.equal(where.tokenId, row.tokenId);
          assert.equal(where.ownerId, row.ownerId);
        }
        return { ownerId: row.ownerId };
      },
    },
    botConversation: {
      findFirst: async () => null,
      create: async () => ({ id: randomUUID() }),
    },
    botMessage: {
      create: async () => {
        writes++;
        return { id: randomUUID(), content: "Hi", createdAt: new Date(), fromBot: false };
      },
    },
  };
  registerBotInbox(app, db as unknown as Database);
  const api = (id: string) => botChatRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  return { app, bot, row, api, owner, authLookups: () => authLookups, counts: () => ({ checks, writes }) };
}

test("DM credential is distinct from ordinary bot credentials, sessions and mixed auth", async t => {
  const { app, bot, row, owner } = fixture(t);
  for (const headers of [{}, { ...bot, cookie: "session=test" }, {
    authorization: "Bearer ibot_" + "A".repeat(43),
  }]) {
    const response = await app.inject({ url: inbox, headers });
    assert.equal(response.statusCode, 401);
    assert.match(String(response.headers["cache-control"]), /no-store/);
  }
  owner.role = "user";
  assert.equal((await app.inject({ url: inbox, headers: bot })).statusCode, 401);
  owner.role = "admin";
  row.enabled = false;
  assert.equal((await app.inject({ url: inbox, headers: bot })).statusCode, 401);
  row.enabled = true;
  row.tokenExpiresAt = new Date(0);
  assert.equal((await app.inject({ url: inbox, headers: bot })).statusCode, 401);
});

test("inbox never initiates DMs, sets a user target or accepts invalid content", async t => {
  const { app, bot, counts } = fixture(t);
  const url = inbox + "/" + randomUUID();
  const send = (payload: { content: string; userId?: string }) => app.inject({ method: "POST", url, headers: bot, payload });
  for (const payload of [
    { content: "" }, { content: "a".repeat(1501) }, { content: "x\0" }, { content: "Hi", userId: "private" },
  ]) assert.equal((await send(payload)).statusCode, 400);
  const filtered = await send({ content: "https://pornhub.com" });
  assert.equal(filtered.statusCode, 400);
  assert.deepEqual(filtered.json(), { error: "content_policy" });
  assert.equal((await send({ content: "Hi" })).statusCode, 404);
  assert.equal((await app.inject({ url: inbox + "?userId=user", headers: bot })).statusCode, 400);
  assert.deepEqual(counts(), { checks: 1, writes: 0 });
});

test("account-bound mutations and a per-participant message budget", async t => {
  const { api, row, counts } = fixture(t);
  const viewerId = randomUUID();
  const user = api(viewerId);
  const input = { botId: row.id, viewerId, content: "Hi" };
  await assert.rejects(api(row.ownerId).send(input), { code: "UNAUTHORIZED" });
  await assert.rejects(user.send({ ...input, threadId: randomUUID() }), { code: "NOT_FOUND" });
  await assert.rejects(api(row.ownerId).send({ ...input, viewerId: row.ownerId }), { code: "NOT_FOUND" });
  await assert.rejects(user.send({ ...input, content: "https://pornhub.com" }), { code: "BAD_REQUEST" });
  for (let n = 0; n < 8; n++) await user.send(input);
  await assert.rejects(user.send(input), { code: "TOO_MANY_REQUESTS" });
  assert.equal(counts().writes, 8);
});


test("the three inbox routes share an IP quota enforced before authentication", async t => {
  const { app, bot, authLookups } = fixture(t);
  const remoteAddress = "192.0.2.10";
  const thread = inbox + "/" + randomUUID();
  const routes = [
    { method: "GET", url: inbox },
    { method: "GET", url: thread },
    { method: "POST", url: thread, payload: { content: "Hi" } },
  ] as const;
  // Only test against the in-process Fastify adapter with synthetic data.
  for (let n = 0; n < 300; n++) {
    const response = await app.inject({ ...routes[n % routes.length], remoteAddress });
    assert.equal(response.statusCode, 401);
  }
  for (const route of routes) {
    const response = await app.inject({ ...route, remoteAddress, headers: bot });
    assert.equal(response.statusCode, 429);
    assert.deepEqual(response.json(), { error: "rate_limited" });
    assert.equal(String(response.headers["retry-after"]), "60");
    assert.match(String(response.headers["cache-control"]), /no-store/);
  }
  assert.equal(authLookups(), 0, "limited requests should never look up a token");
  assert.equal((await app.inject({ ...routes[0], remoteAddress: "192.0.2.11" })).statusCode, 401);
});
