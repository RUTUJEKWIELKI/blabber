import assert from "node:assert/strict";
import { test } from "node:test";
import { IncommonBotInboxClient, IncommonError } from "../dist/index.js";

const token = "ibdm_" + "d".repeat(43);
const origin = "https://api.example.test";
const threadId = "123e4567-e89b-12d3-a456-426614174000";
const message = { id: "m1", fromBot: false, content: "Hi bot", createdAt: "2026-01-02T03:04:05.000Z" };

function fake(t, respond) {
  return t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + token);
    assert.equal(new Headers(init.headers).get("cookie"), null);
    return respond(url, init);
  });
}

test("list, read and reply use the inbox routes with cursor paging", async (t) => {
  const calls = [];
  fake(t, (url, init) => {
    calls.push([url, init]);
    if (init.method === "POST") {
      return Response.json({ ...message, fromBot: true, content: "Hello!" }, { status: 201 });
    }
    if (url.includes("/inbox/" + threadId)) {
      return Response.json({
        threadId, blocked: false, canSend: true, messages: [message], next: null,
      });
    }
    return Response.json({
      threads: [{ threadId, updatedAt: message.createdAt, canReply: true }], next: threadId,
    });
  });
  const client = new IncommonBotInboxClient({ origin, token });
  const page = await client.listThreads();
  assert.equal(page.threads[0].threadId, threadId);
  assert.equal(page.next, threadId);
  assert.equal(calls[0][0], origin + "/api/bots/v1/inbox");

  await client.listThreads(threadId);
  assert.equal(calls[1][0], origin + "/api/bots/v1/inbox?before=" + threadId);

  const thread = await client.readThread(threadId);
  assert.equal(thread.canSend, true);
  assert.deepEqual(thread.messages, [message]);

  const sent = await client.sendMessage(threadId, "  Hello!  ");
  assert.equal(sent.fromBot, true);
  assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { content: "Hello!" });
});

test("rejects wrong token kinds and invalid input before HTTP", async (t) => {
  const request = fake(t, () => assert.fail("unexpected request"));
  assert.throws(() => new IncommonBotInboxClient({ origin, token: "ibot_" + "t".repeat(43) }),
    { code: "invalid_token" });
  const client = new IncommonBotInboxClient({ origin, token });
  await assert.rejects(client.readThread("not-a-uuid"), { code: "invalid_request" });
  await assert.rejects(client.sendMessage(threadId, "  "), { code: "invalid_request" });
  await assert.rejects(client.sendMessage(threadId, "x".repeat(1501)), { code: "invalid_request" });
  await assert.rejects(client.listThreads("nope"), { code: "invalid_request" });
  assert.equal(request.mock.callCount(), 0);
});

test("inbox errors map to stable codes", async (t) => {
  let response;
  fake(t, () => response);
  const client = new IncommonBotInboxClient({ origin, token });
  const cases = [
    [401, "dm_token_required"], [404, "thread_unavailable"],
    [403, "reply_not_allowed"], [409, "refresh_required"],
    [429, "rate_limited"], [500, "inbox_unavailable"],
  ];
  for (const [status, code] of cases) {
    response = Response.json({ error: code }, { status });
    await assert.rejects(client.listThreads(), (error) => {
      assert.ok(error instanceof IncommonError);
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      return true;
    });
  }
});
