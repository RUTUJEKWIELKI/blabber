import assert from "node:assert/strict";
import { test } from "node:test";
import { IncommonError, IncommonSessionClient } from "../dist/index.js";

const origin = "https://api.example.test";
const cookie = "better-auth.session_token=abc123.sig";

function fake(t, respond) {
  return t.mock.method(globalThis, "fetch", async (url, init) => respond(url, init));
}

test("queries encode input, mutations post JSON, cookie is sent", async (t) => {
  const calls = [];
  fake(t, (url, init) => {
    calls.push([url, init]);
    return Response.json({ result: { data: { id: "u1", username: "ala" } } });
  });
  const client = new IncommonSessionClient({ origin, cookie });
  assert.deepEqual(await client.myUsername(), { id: "u1", username: "ala" });
  assert.equal(calls[0][0], origin + "/trpc/user.myUsername");
  assert.equal(calls[0][1].method, "GET");
  assert.equal(new Headers(calls[0][1].headers).get("cookie"), cookie);

  await client.api.user.profile({ username: "ala" });
  assert.equal(calls[1][0], origin + "/trpc/user.profile?input=" +
    encodeURIComponent(JSON.stringify({ username: "ala" })));

  await client.claimUsername("u1", "ala_1");
  assert.equal(calls[2][0], origin + "/trpc/user.claimMyUsername");
  assert.equal(calls[2][1].method, "POST");
  assert.deepEqual(JSON.parse(calls[2][1].body), { expectedUserId: "u1", username: "ala_1" });

  await client.deleteUpload("uploads/u1/abc.png");
  assert.deepEqual(JSON.parse(calls[3][1].body), { key: "uploads/u1/abc.png" });

  await client.deleteSpace("space1", "My Space");
  assert.deepEqual(JSON.parse(calls[4][1].body), { spaceId: "space1", confirmation: "My Space" });

  await client.readConversationImages({ viewerId: "u1", conversationId: "c1", avatarOnly: true });
  assert.deepEqual(JSON.parse(calls[5][1].body),
    { viewerId: "u1", conversationId: "c1", avatarOnly: true });
});

test("unknown procedures fail locally without HTTP", async (t) => {
  const request = fake(t, () => assert.fail("unexpected request"));
  const client = new IncommonSessionClient({ origin });
  await assert.rejects(client.call("nope.nope"), { code: "unknown_procedure" });
  assert.equal(request.mock.callCount(), 0);
});

test("tRPC errors map to stable codes with the server message", async (t) => {
  let response;
  fake(t, () => response);
  const client = new IncommonSessionClient({ origin, cookie });
  const cases = [
    [403, "FORBIDDEN", "Username required", "username_required"],
    [409, "CONFLICT", "That username is already taken", "username_taken"],
    [409, "CONFLICT", "That username is reserved", "username_reserved"],
    [401, "UNAUTHORIZED", "Authentication required", "unauthorized"],
    [404, "NOT_FOUND", "Upload not found", "not_found"],
    [429, "TOO_MANY_REQUESTS", "Too many uploads, try again later", "rate_limited"],
  ];
  for (const [status, trpcCode, message, code] of cases) {
    response = Response.json(
      { error: { message, code: -32000, data: { code: trpcCode, httpStatus: status, stack: "secret" } } },
      { status });
    await assert.rejects(client.call("user.claimMyUsername", {}), (error) => {
      assert.ok(error instanceof IncommonError);
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.equal(error.trpcCode, trpcCode);
      assert.equal(error.serverMessage, message);
      assert.equal(error.procedure, "user.claimMyUsername");
      assert.equal(error.message.includes("secret"), false);
      return true;
    });
  }
});

test("sign-up keeps the session cookie and maps reserved/taken errors", async (t) => {
  let response;
  const calls = [];
  fake(t, (url, init) => { calls.push([url, init]); return response; });
  const client = new IncommonSessionClient({ origin });
  response = Response.json(
    { user: { id: "u1", username: "ala" }, token: "tok" },
    { headers: { "Set-Cookie": cookie + "; Path=/; HttpOnly" } });
  const { user } = await client.signUp({
    name: "Ala", email: "ala@example.test", password: "A-test-password1234", username: "ala",
  });
  assert.equal(user.username, "ala");
  assert.equal(client.cookie, cookie);
  assert.equal(calls[0][0], origin + "/api/auth/sign-up/email");

  response = Response.json(
    { code: "USERNAME_RESERVED", message: "error.usernameReserved" }, { status: 409 });
  await assert.rejects(
    client.signUp({ name: "Ala", email: "a@example.test", password: "x", username: "admin" }),
    { code: "username_reserved", status: 409 });
  response = Response.json(
    { code: "USERNAME_TAKEN", message: "error.usernameTaken" }, { status: 409 });
  await assert.rejects(client.signIn("ala@example.test", "x"), { code: "username_taken" });

  response = Response.json(null);
  assert.equal(await client.getSession(), null);
  response = Response.json({ user: { id: "u1" }, session: { id: "s1" } });
  assert.equal((await client.getSession()).user.id, "u1");

  response = Response.json({ success: true });
  await client.signOut();
  assert.equal(client.cookie, undefined);
});

test("uploadMedia presigns, PUTs bytes with signed headers, returns key and URL", async (t) => {
  const calls = [];
  fake(t, (url, init) => {
    calls.push([url, init]);
    if (url.includes("/trpc/")) {
      return Response.json({ result: { data: {
        uploadUrl: "https://storage.example.test/put?sig=1",
        publicUrl: origin + "/uploads/u1/abc.png",
        key: "uploads/u1/abc.png", expiresIn: 300,
      } } });
    }
    return new Response(null, { status: 200 });
  });
  const client = new IncommonSessionClient({ origin, cookie });
  const body = new Uint8Array([1, 2, 3]);
  const result = await client.uploadMedia({ purpose: "story", contentType: "image/png", body });
  assert.deepEqual(result, { key: "uploads/u1/abc.png", publicUrl: origin + "/uploads/u1/abc.png" });
  assert.deepEqual(JSON.parse(calls[0][1].body),
    { contentType: "image/png", size: 3, purpose: "story" });
  assert.equal(calls[1][0], "https://storage.example.test/put?sig=1");
  assert.equal(calls[1][1].method, "PUT");
  const headers = new Headers(calls[1][1].headers);
  assert.equal(headers.get("content-type"), "image/png");
  assert.equal(headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(headers.get("cookie"), null);
});

test("events yields parsed SSE frames and skips heartbeats", async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode(":ok\n\n"));
      controller.enqueue(enc.encode('event: message\ndata: {"type":"message","id":"m1"}\n\n'));
      controller.enqueue(enc.encode(":ping\n\n"));
      controller.enqueue(enc.encode('data: {"type":"typing","userId":"u2"}\n\n'));
      controller.close();
    },
  });
  fake(t, (url, init) => {
    assert.equal(url, origin + "/api/events");
    assert.equal(new Headers(init.headers).get("cookie"), cookie);
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  });
  const client = new IncommonSessionClient({ origin, cookie });
  const events = [];
  for await (const event of client.events()) events.push(event);
  assert.deepEqual(events, [
    { type: "message", id: "m1" },
    { type: "typing", userId: "u2" },
  ]);
});

test("uploadMedia refuses a non-https or userinfo uploadUrl before any PUT", async (t) => {
  for (const uploadUrl of [
    "http://storage.example.test/put?sig=1",
    "https://user:pass@storage.example.test/put?sig=1",
    "https://169.254.169.254/latest/meta-data",
    "not a url",
  ]) {
    const calls = [];
    fake(t, (url) => {
      calls.push(url);
      return Response.json({ result: { data: {
        uploadUrl, publicUrl: "", key: "uploads/u1/abc.png", expiresIn: 300,
      } } });
    });
    const client = new IncommonSessionClient({
      origin, cookie,
      // Pinning hosts also rejects the metadata IP above; the scheme
      // and userinfo cases fail even without an allowlist.
      storageHosts: ["storage.example.test"],
    });
    await assert.rejects(
      client.uploadMedia({ purpose: "story", contentType: "image/png", body: new Uint8Array([1]) }),
      { code: "invalid_upload_url" },
      uploadUrl,
    );
    assert.equal(calls.length, 1, "only the presign call, no PUT: " + uploadUrl);
  }
});

test("uploadMedia enforces the storageHosts allowlist and allows loopback http", async (t) => {
  const calls = [];
  fake(t, (url) => {
    calls.push(url);
    if (url.includes("/trpc/")) {
      return Response.json({ result: { data: {
        uploadUrl: "https://evil.example.test/put?sig=1",
        publicUrl: "", key: "uploads/u1/abc.png", expiresIn: 300,
      } } });
    }
    return new Response(null, { status: 200 });
  });
  const pinned = new IncommonSessionClient({
    origin, cookie, storageHosts: ["*.storage.example.test", "files.example.test"],
  });
  await assert.rejects(
    pinned.uploadMedia({ purpose: "story", contentType: "image/png", body: new Uint8Array([1]) }),
    { code: "invalid_upload_url" },
  );
  assert.equal(calls.length, 1);

  // Local development: http to loopback storage is fine without a pin.
  fake(t, (url) => {
    if (url.includes("/trpc/")) {
      return Response.json({ result: { data: {
        uploadUrl: "http://localhost:9000/assets/uploads/u1/abc.png?sig=1",
        publicUrl: "http://localhost:9000/assets/uploads/u1/abc.png",
        key: "uploads/u1/abc.png", expiresIn: 300,
      } } });
    }
    return new Response(null, { status: 200 });
  });
  const local = new IncommonSessionClient({ origin: "http://localhost:3000", cookie });
  const result = await local.uploadMedia({
    purpose: "story", contentType: "image/png", body: new Uint8Array([1]),
  });
  assert.equal(result.key, "uploads/u1/abc.png");
});
