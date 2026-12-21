import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { newBotDMToken } from "@blabber/api/lib/bot-account";
import { botChatRouter } from "@blabber/api/routers/botChat";
import { safetyRouter } from "@blabber/api/routers/safety";
import { createPrismaClient } from "@blabber/db";
import Fastify from "fastify";

import { registerBotInbox } from "./bot-inbox";

// Keep CI tests local to the node:test process, even on Redis-enabled runners.
delete process.env.REDIS_URL;

// Optional: run with the same loopback-only Prisma transport as CI e2e.
// No non-local database or application secrets are needed or accepted.
test("user → isolated DM inbox → single bot reply → report & block", {
  skip: !process.execArgv.some(arg => arg.endsWith("/db/test/local-postgres.mjs")),
}, async (t) => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(process.env.NODE_ENV, "test");
  const db = createPrismaClient({ DATABASE_URL: url.href });
  const app = Fastify({ logger: false });
  registerBotInbox(app, db);
  const [owner, visitor, other] = [randomUUID(), randomUUID(), randomUUID()] as const;
  const ids = [owner, visitor, other];
  const botId = randomUUID();
  t.after(async () => {
    await app.close();
    await db.feedback.deleteMany({ where: { pagePath: "/bots/" + botId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const key = newBotDMToken();
  const secondKey = newBotDMToken();
  await db.user.createMany({
    data: ids.map(id => ({ id, email: id + "@example.test", role: id === owner ? "admin" : "user", name: id })),
  });
  await db.botAccount.createMany({ data: [
    { id: botId, ownerId: owner, handle: "a" + botId.slice(0, 8), name: "One", enabled: true, ...key.data },
    { ownerId: owner, handle: "b" + botId.slice(0, 8), name: "Two", enabled: true, ...secondKey.data },
  ] });
  const session = (id: string) => botChatRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  const api = session(visitor);
  const viewer = { viewerId: visitor, botId };
  const path = "/api/bots/v1/inbox";
  const request = (url: string, token = key.token, payload?: Record<string, string>) =>
    app.inject({ url, method: payload ? "POST" : "GET", headers: { authorization: "Bearer " + token }, payload });
  assert.deepEqual((await request(path)).json(), { threads: [], next: null });
  const userMessage = await api.send({ ...viewer, content: "Hello!" });
  const inbox = await request(path);
  assert.equal(inbox.statusCode, 200);
  assert.ok(!inbox.body.includes(visitor) && !inbox.body.includes("Hello!"));
  const threadId = inbox.json().threads[0].threadId;
  const route = path + "/" + threadId;
  assert.equal((await request(route, secondKey.token)).statusCode, 404);
  assert.equal((await request(route, secondKey.token, { content: "Unauthorized" })).statusCode, 404);
  assert.equal((await request(route + "?before=" + randomUUID())).statusCode, 404);
  assert.deepEqual((await request(route)).json().messages, [userMessage]);
  assert.deepEqual((await session(other).history({ viewerId: other, botId })).messages, []);
  await assert.rejects(session(other).history({ viewerId: other, botId, threadId }), { code: "NOT_FOUND" });
  await assert.rejects(session(other).history(viewer), { code: "UNAUTHORIZED" });
  const responses = await Promise.all([
    request(route, key.token, { content: "Reply" }),
    request(route, key.token, { content: "Reply" }),
  ]);
  assert.equal(responses.filter(r => r.statusCode === 201).length, 1);
  assert.ok(responses.every(r => [201, 403, 409].includes(r.statusCode)), responses.map(r => r.body).join(" "));
  const sent = responses.find(r => r.statusCode === 201)!.json();
  assert.equal((await request(route, key.token, { content: "Another" })).statusCode, 403);
  const history = await api.history(viewer);
  assert.deepEqual(history.messages, [sent, userMessage]);
  assert.equal(history.messages[0]?.fromBot, true);
  assert.deepEqual((await request(route + "?before=" + sent.id)).json().messages, [userMessage]);
  await assert.rejects(api.report({ ...viewer, messageId: userMessage.id }), { code: "NOT_FOUND" });
  await api.setBlocked({ ...viewer, blocked: true });
  assert.deepEqual((await request(path)).json().threads, []);
  assert.equal((await request(route)).statusCode, 404);
  await api.report({ ...viewer, messageId: sent.id });
  await api.report({ ...viewer, messageId: sent.id });
  const reports = await db.feedback.findMany({ where: { pagePath: "/bots/" + botId } });
  assert.equal(reports.length, 1);
  assert.equal(reports[0]?.userId, null);
  assert.ok(reports[0]?.message.includes(sent.id) && !reports[0].message.includes(userMessage.content));
  await api.setBlocked({ ...viewer, blocked: false });
  assert.equal((await request(route, key.token, { content: "Another" })).statusCode, 403);
  await api.send({ ...viewer, content: "Again?" });
  for (const [blockerId, blockedId] of [[visitor, owner], [owner, visitor]] as const) {
    const safety = safetyRouter.createCaller({ db, session: { user: { username: "fixture_user", id: blockerId } } } as never);
    await safety.toggleBlock({ userId: blockedId });
    assert.equal((await request(route)).statusCode, 404);
    assert.deepEqual((await request(path)).json().threads, []);
    await assert.rejects(api.send({ ...viewer, content: "No" }), { code: "NOT_FOUND" });
    await safety.toggleBlock({ userId: blockedId });
    assert.equal((await request(route, key.token, { content: "Old grant" })).statusCode, 403);
    await api.send({ ...viewer, content: "New grant" });
  }
  await db.botConversation.update({ where: { id: threadId }, data: { replyUntil: new Date(0) } });
  assert.equal((await request(route, key.token, { content: "Expired" })).statusCode, 403);
  await db.botAccount.update({ where: { id: botId }, data: { tokenId: null, tokenHash: null, tokenExpiresAt: null } });
  assert.equal((await request(route)).statusCode, 401);
});
