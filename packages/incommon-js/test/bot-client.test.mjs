import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { IncommonClient, IncommonError } from "../dist/index.js";

const token = "ibot_" + "t".repeat(43);
const origin = "https://api.example.test";
const opts = { origin, token };
const createdAt = "2026-01-02T03:04:05.000Z";
const post = { id: "p1", content: "Hello!", createdAt };
const who = {
  owner: { id: "u1", username: null },
  credential: {
    id: "token1", name: "test", scopes: ["posts:read", "posts:write"],
    createdAt, expiresAt: "2026-02-01T03:04:05.000Z",
  },
};

// Fake only the network boundary. Node's test context restores global fetch.
function fake(t, respond) {
  return t.mock.method(globalThis, "fetch", async (url, init) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer " + token);
    assert.equal(headers.get("cookie"), null);
    assert.equal(init.credentials, "omit");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(url.includes(token), false);
    return respond(url, init);
  });
}

function failure(code, status, retryAfterSeconds) {
  return (error) => {
    assert.ok(error instanceof IncommonError);
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    assert.equal(error.retryAfterSeconds, retryAfterSeconds);
    assert.equal(error.cause, undefined);
    for (const value of [inspect(error), error.stack, JSON.stringify(error)]) {
      assert.equal(value.includes(token), false);
    }
    return true;
  };
}

test("me, listPosts and publishPost use only the expected routes, bodies and DTO fields", async (t) => {
  const request = fake(t, (url, init) => {
    if (init.method === "POST") {
      assert.equal(url, origin + "/api/bots/v1/posts");
      assert.equal(new Headers(init.headers).get("content-type"), "application/json");
      assert.deepEqual(JSON.parse(init.body), { content: post.content });
      return Response.json({ post: { ...post, internal: token } }, { status: 201 });
    }
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    if (url === origin + "/api/bots/v1/me") {
      return Response.json({ ...who, credential: { ...who.credential, internal: token } });
    }
    assert.equal(url, origin + "/api/bots/v1/posts");
    return Response.json({ posts: [{ ...post, internal: token }] });
  });
  const client = new IncommonClient({ ...opts, origin: origin + "/" });
  assert.equal(inspect(client).includes(token), false);
  assert.equal(JSON.stringify(client).includes(token), false);
  assert.deepEqual(await client.me(), who);
  assert.deepEqual(await client.listPosts(), [post]);
  assert.deepEqual(await client.publishPost("  Hello!  "), post);
  assert.equal(request.mock.callCount(), 3);
});

test("supports a local API and accepts both empty and full snapshots", async (t) => {
  let posts = [];
  fake(t, (url) => {
    assert.equal(url, "http://localhost:3000/api/bots/v1/posts");
    return Response.json({ posts });
  });
  const client = new IncommonClient({ ...opts, origin: "http://localhost:3000" });
  assert.deepEqual(await client.listPosts(), []);
  posts = Array.from({ length: 20 }, (_, i) => ({ ...post, id: String(i) }));
  assert.deepEqual(await client.listPosts(), posts);
});

test("rejects unsafe configuration and invalid post content before any HTTP request", async (t) => {
  const request = fake(t, () => assert.fail("unexpected request"));
  for (const bad of ["http://api.example.test", origin + "/other", origin + "?q=1", origin + "#fragment"]) {
    assert.throws(() => new IncommonClient({ ...opts, origin: bad }), failure("invalid_origin"));
  }
  assert.throws(() => new IncommonClient({ ...opts, token: "invalid" }), failure("invalid_token"));
  for (const timeoutMs of [0, -1, 1.5, 2 ** 31]) {
    assert.throws(() => new IncommonClient({ ...opts, timeoutMs }), failure("invalid_timeout"));
  }
  const client = new IncommonClient(opts);
  for (const body of [null, {}, "  ", "x\0y", "x".repeat(281), "🙂".repeat(141), "Hello @someone!"]) {
    await assert.rejects(client.publishPost(body), failure("invalid_post"));
  }
  assert.equal(request.mock.callCount(), 0);
});

test("rejects malformed or unexpected success responses", async (t) => {
  let response;
  fake(t, () => response);
  const client = new IncommonClient(opts);
  for (const malformed of [null, {}, { ...who, owner: {} },
    { ...who, credential: { ...who.credential, scopes: ["other"] } }]) {
    response = Response.json(malformed);
    await assert.rejects(client.me(), failure("invalid_response"));
  }
  for (const posts of [null, "wrong", [{ ...post, content: null }], Array(21).fill(post)]) {
    response = Response.json({ posts });
    await assert.rejects(client.listPosts(), failure("invalid_response"));
  }
  response = new Response("Not JSON: " + token);
  await assert.rejects(client.me(), failure("invalid_response", 200));
  response = Response.json({ post });
  await assert.rejects(client.publishPost("Hi"), failure("invalid_response", 200));
});

test("HTTP errors are sanitized, with Retry-After preserved and no write retries", async (t) => {
  let response;
  const request = fake(t, () => response);
  const client = new IncommonClient(opts);
  const cases = [
    [400, "invalid_post"], [401, "invalid_token"], [403, "insufficient_scope"],
    [403, "account_unavailable"], [429, "rate_limited", 60],
  ];
  for (const [status, code, retry] of cases) {
    response = Response.json({ error: code, detail: token }, {
      status, headers: retry ? { "Retry-After": String(retry) } : {},
    });
    await assert.rejects(client.publishPost("Hi"), failure(code, status, retry));
  }
  response = new Response("<html>" + token, { status: 503 });
  await assert.rejects(client.publishPost("Hi"), failure("http_error", 503));
  response = Response.json({ error: token }, { status: 500 });
  await assert.rejects(client.publishPost("Hi"), failure("http_error", 500));
  assert.equal(request.mock.callCount(), cases.length + 2);
});

test("network failure after a write is not retried and does not expose a raw cause", async (t) => {
  const request = fake(t, () => { throw new Error("offline: " + token); });
  await assert.rejects(new IncommonClient(opts).publishPost("Hi"), failure("network_error"));
  assert.equal(request.mock.callCount(), 1);
});

test("request and response body deadlines are both enforced", async (t) => {
  let readBody = false;
  const request = fake(t, (_, { signal }) => {
    const wait = () => new Promise((_, reject) => {
      // AbortSignal.timeout itself does not keep the Node process alive.
      const timer = setTimeout(() => reject(new Error("signal never fired")), 1000);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
    return readBody ? { status: 200, ok: true, headers: new Headers(), json: wait } : wait();
  });
  const client = new IncommonClient({ ...opts, timeoutMs: 20 });
  await assert.rejects(client.publishPost("Hi"), failure("timeout"));
  readBody = true;
  await assert.rejects(client.me(), failure("timeout", 200));
  assert.equal(request.mock.callCount(), 2);
});

test("client accepts both opaque post bearer sizes but not sibling token types", async (t) => {
  const extended = "ibot_" + "t".repeat(64);
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(who));
  for (const candidate of [token, extended]) {
    const client = new IncommonClient({ ...opts, token: candidate });
    await client.me();
    assert.equal(new Headers(request.mock.calls.at(-1).arguments[1].headers).get("authorization"), "Bearer " + candidate);
  }
  assert.throws(() => new IncommonClient({ ...opts, token: extended.replace("ibot_", "ibdm_") }), { code: "invalid_token" });
  assert.throws(() => new IncommonClient({ ...opts, token: extended.slice(0, -1) }), { code: "invalid_token" });
});
