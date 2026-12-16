// Exercise the actual copyable script, not a second implementation of it.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const guide = await readFile(new URL("../content/docs/first-bot.mdx", import.meta.url), "utf8");
const script = guide.match(/```js\n([\s\S]*?)\n```/)[1];
const env = parseEnv(guide.match(/```dotenv\n([\s\S]*?)\n```/)[1]);
const token = "test-token-only";

async function run(t, { origin = env.INCOMMON_ORIGIN, secret = token, scopes = ["posts:read"],
  status = 200, username = "ada", count = 0, error } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "first-bot-"));
  const file = join(dir, "first-bot.mjs");
  const previous = process.env;
  t.after(async () => {
    process.env = previous;
    await rm(dir, { recursive: true, force: true });
  });
  process.env = { INCOMMON_ORIGIN: origin, INCOMMON_TOKEN: secret };
  await writeFile(file, script);
  const lines = [];
  t.mock.method(console, "log", (...parts) => lines.push(parts.join(" ")));
  const paths = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = paths.length ? "/posts" : "/me";
    paths.push(path);
    assert.equal(url, origin + "/api/bots/v1" + path);
    assert.equal(options.method ?? "GET", "GET");
    assert.deepEqual(options.headers, { Authorization: "Bearer " + token });
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (status !== 200) return new Response("private error", { status });
    if (path === "/me") return Response.json({ owner: { username, id: "42" }, credential: { scopes } });
    return Response.json({ posts: Array.from({ length: count }, () => ({ createdAt: "2026-03-01T12:00:00Z", content: "private fixture" })) });
  });
  const result = import(pathToFileURL(file));
  if (error) {
    await assert.rejects(result, error);
    assert.deepEqual(lines, []);
  } else {
    await result;
    assert.deepEqual(lines, [
      "Connected as " + (username ? "@" + username : "42"),
      "Eligible posts: " + count,
      "Latest: " + (count ? "2026-03-01T12:00:00Z" : "none yet"),
    ]);
  }
  return paths;
}

for (const count of [0, 1, 20]) {
  test("reads " + count + " eligible posts without printing secrets or content", async (t) => {
    const options = count === 1 ? { count, username: null, origin: "https://api.example.org" } : { count };
    assert.deepEqual(await run(t, options), ["/me", "/posts"]);
  });
}
for (const scopes of [["posts:write"], ["posts:read", "posts:write"]]) {
  test("rejects " + scopes.join(" + ") + " before listing posts", async (t) => {
    assert.deepEqual(await run(t, { scopes, error: /Use a read-only token/ }), ["/me"]);
  });
}
for (const status of [401, 403, 429, 500]) {
  test("stops on HTTP " + status, async (t) => {
    assert.deepEqual(await run(t, { status, error: { message: "/me: HTTP " + status } }), ["/me"]);
  });
}
test("refuses the unchanged placeholder", async (t) => {
  assert.deepEqual(await run(t, { secret: env.INCOMMON_TOKEN, error: /Check both lines/ }), []);
});
for (const origin of ["http://api.example.org", "https://user@example.org", "https://example.org/docs", "http://localhost:3001", "invalid"]) {
  test("never sends a token to " + origin, async (t) => {
    assert.deepEqual(await run(t, { origin, error: /Use an HTTPS API origin/ }), []);
  });
}
