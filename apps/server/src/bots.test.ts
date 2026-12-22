import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";

import type { Database } from "@blabber/db";
import Fastify from "fastify";

import { registerBotRoutes } from "./bots";
import { registerMaintenance } from "./maintenance";

const prefix = "/api/bots/v1";
const origin = "https://web.example.test";
const session = { cookie: "test=owner", origin };
const bearer = (token: string) => ({ authorization: "Bearer " + token });

type Token = {
  id: string;
  ownerId: string;
  name: string;
  tokenHash: string;
  scopes: string[];
  expiresAt: Date;
  createdAt: Date;
};
function metadata(row: Token) {
  const { id, name, scopes, createdAt, expiresAt } = row;
  return { id, name, scopes, createdAt, expiresAt };
}

function fixture(t: TestContext, sessionCreatedAt: Date = new Date()) {
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  const tokens: Token[] = [];
  const posts: { authorId: string; content: string }[] = [];
  const owner = { id: "owner", username: "test", isPrivate: false, suspendedUntil: null as Date | null };
  const state = { deactivatedAt: null as Date | null, deleting: false };
  const safeSelect = { id: true, name: true, scopes: true, createdAt: true, expiresAt: true };
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    user: { findUnique: async () => owner },
    accountState: { findUnique: async () => state },
    accountDeletion: { findFirst: async () => state.deleting ? { id: "pending" } : null },
    botToken: {
      deleteMany: async ({ where }: { where: { ownerId: string; id?: string; expiresAt?: { lte: Date } } }) => {
        const index = tokens.findIndex((row) => row.ownerId === where.ownerId &&
          (where.expiresAt ? row.expiresAt <= where.expiresAt.lte : where.id === row.id));
        return { count: index < 0 ? 0 : tokens.splice(index, 1).length };
      },
      count: async () => tokens.length,
      create: async ({ data, select }: { data: Omit<Token, "id" | "createdAt">; select: unknown }) => {
        assert.deepEqual(select, safeSelect);
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        tokens.push(row);
        return metadata(row);
      },
      findMany: async ({ where, select }: { where: { ownerId: string; expiresAt: { gt: Date } }; select: unknown }) => {
        assert.deepEqual(select, safeSelect);
        return tokens.filter((row) => row.ownerId === where.ownerId && row.expiresAt > where.expiresAt.gt).map(metadata);
      },
      findUnique: async ({ where, select }: { where: { tokenHash: string }; select: unknown }) => {
        assert.deepEqual(select, { ...safeSelect, ownerId: true, oauthApp: { select: { ownerId: true } } });
        const row = tokens.find((entry) => entry.tokenHash === where.tokenHash);
        return row ? { ...metadata(row), ownerId: row.ownerId, oauthApp: null } : null;
      },
    },
    post: {
      create: async ({ data }: { data: { authorId: string; content: string } }) => {
        posts.push(data);
        return { id: "post", content: data.content, createdAt: new Date() };
      },
    },
    postMetaSocial: {
      create: async ({ data }: { data: unknown }) => {
        assert.deepEqual(data, { postId: "post", authorId: "owner", visibility: "public" });
      },
    },
    $queryRaw: async (_query: TemplateStringsArray, ownerId: string) => {
      assert.equal(ownerId, owner.id);
      return [
        { id: "published", content: "Published" },
        { id: "restricted", content: "Sample", title: "[NSFW] Example" },
        { id: "labeled", content: "18+: Sample" },
      ];
    },
  };
  registerBotRoutes(app, {
    db: db as unknown as Database, redis: null, webOrigins: [origin],
    // Fresh sign-in: step-up confirmed for token issuance.
    sessionInfo: async (req) => {
      const userId = req.headers.cookie?.split("=")[1];
      return userId
        ? { userId, sessionId: "session-" + userId, sessionCreatedAt }
        : null;
    },
  });
  const issue = async (scopes = ["posts:read"]) => {
    const response = await app.inject({
      method: "POST", url: prefix + "/tokens", headers: session,
      payload: { name: "  Reader  ", scopes },
    });
    assert.equal(response.statusCode, 201);
    assert.match(response.headers["cache-control"] as string, /no-store/);
    return response.json<{ token: string; credential: { id: string; name: string; expiresAt: string } }>();
  };
  return { app, tokens, posts, owner, state, issue };
}

test("public discovery accepts either base URL and never personalizes its response", async (t) => {
  const { app, issue } = fixture(t);
  const index = await app.inject({ url: prefix });
  assert.equal(index.statusCode, 200);
  assert.equal(index.headers["cache-control"], "private, no-store");
  assert.deepEqual(index.json(), {
    version: "v1",
    docs: "/docs/bot-api",
    openapi: "/openapi/bot-v1.json",
    endpoints: [
      { method: "GET", path: prefix + "/me", auth: "bearer", scopes: [] },
      { method: "GET", path: prefix + "/posts", auth: "bearer", scopes: ["posts:read"] },
      { method: "POST", path: prefix + "/posts", auth: "bearer", scopes: ["posts:write"] },
      { method: "GET", path: prefix + "/tokens", auth: "session", scopes: [] },
      { method: "POST", path: prefix + "/tokens", auth: "session", scopes: [] },
      { method: "DELETE", path: prefix + "/tokens/{id}", auth: "session", scopes: [] },
      { method: "GET", path: prefix + "/inbox", auth: "dm-bearer", scopes: [] },
      { method: "GET", path: prefix + "/inbox/{threadId}", auth: "dm-bearer", scopes: [] },
      { method: "POST", path: prefix + "/inbox/{threadId}", auth: "dm-bearer", scopes: [] },
    ],
  });
  const { token } = await issue();
  const withHeaders = await app.inject({
    url: prefix + "/", headers: { ...session, ...bearer(token), host: "other.example.test" },
  });
  assert.equal(withHeaders.statusCode, 200);
  assert.equal(withHeaders.body, index.body);
  assert.equal(withHeaders.headers["set-cookie"], undefined);
  const query = await app.inject({ url: prefix + "?extra=1" });
  assert.equal(query.statusCode, 400);
  assert.deepEqual(query.json(), { error: "unexpected_query" });
  for (const path of ["/me", "/posts", "/tokens"]) {
    assert.equal((await app.inject({ url: prefix + path })).statusCode, 401);
  }
  assert.equal((await app.inject({ url: prefix + "/unknown" })).statusCode, 404);
});

test("session-only issue, one-time secret, owner-only list and revocation", async (t) => {
  const { app, issue, tokens } = fixture(t);
  const { token, credential } = await issue();
  assert.match(token, /^ibot_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64})$/);
  assert.equal(credential.name, "Reader");
  assert.equal(tokens[0]?.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(tokens).includes(token));
  const remaining = Date.parse(credential.expiresAt) - Date.now();
  assert.ok(remaining > 29 * 86400_000 && remaining <= 30 * 86400_000);
  const url = prefix + "/tokens";
  const list = await app.inject({ url, headers: session });
  assert.deepEqual(list.json(), { tokens: [credential] });
  assert.doesNotMatch(list.body, /tokenHash|ibot_/);
  const other = { ...session, cookie: "test=other" };
  assert.deepEqual((await app.inject({ url, headers: other })).json(), { tokens: [] });
  const me = await app.inject({ url: prefix + "/me", headers: bearer(token) });
  assert.deepEqual(me.json(), { owner: { id: "owner", username: "test" }, credential });
  assert.equal((await app.inject({ url, headers: { ...session, ...bearer(token) } })).statusCode, 401);
  const revoke = { method: "DELETE", url: url + "/" + credential.id } as const;
  assert.equal((await app.inject({ ...revoke, headers: other })).statusCode, 404);
  assert.equal((await app.inject({ ...revoke, headers: { ...session, origin: "https://other.test" } })).statusCode, 403);
  assert.equal((await app.inject({ ...revoke, headers: session })).statusCode, 204);
  assert.equal((await app.inject({ url: prefix + "/me", headers: bearer(token) })).statusCode, 401);
});

test("creation requires session, trusted Origin and an explicit, unique scope list", async (t) => {
  const { app, tokens } = fixture(t);
  const create = { method: "POST", url: prefix + "/tokens" } as const;
  const payload = { name: "Reader", scopes: ["posts:read"] };
  assert.equal((await app.inject({ ...create, payload, headers: { origin } })).statusCode, 401);
  assert.equal((await app.inject({ ...create, payload, headers: { cookie: session.cookie } })).statusCode, 403);
  for (const invalid of [{ scopes: [] }, { scopes: ["admin"] }, { scopes: ["posts:read", "posts:read"] },
    { ownerId: "other" }, { name: "  " }]) {
    const res = await app.inject({ ...create, headers: session, payload: { ...payload, ...invalid } });
    assert.equal(res.statusCode, 400);
  }
  assert.equal(tokens.length, 0);
});

test("bearer never falls back to cookies; scope checks are independent", async (t) => {
  const { app, issue, posts } = fixture(t);
  const url = prefix + "/posts";
  const read = bearer((await issue()).token);
  const write = bearer((await issue(["posts:write"])).token);
  assert.equal((await app.inject({ url, headers: session })).statusCode, 401);
  assert.equal((await app.inject({ url: url + "?author=other", headers: read })).statusCode, 400);
  assert.equal((await app.inject({ url, headers: write })).statusCode, 403);
  assert.deepEqual((await app.inject({ url, headers: read })).json(), { posts: [{ id: "published", content: "Published" }] });
  const create = { method: "POST", url, payload: { content: "  New  " } } as const;
  assert.equal((await app.inject({ ...create, headers: read })).statusCode, 403);
  const ok = await app.inject({ ...create, headers: write });
  assert.equal(ok.statusCode, 201);
  assert.equal(ok.json().post.content, "New");
  assert.deepEqual(posts, [{ authorId: "owner", content: "New" }]);
});

test("strict text-only publishing rejects targeting and limits writes per owner across tokens", async (t) => {
  const { app, issue, posts } = fixture(t);
  const write = { method: "POST", url: prefix + "/posts", headers: bearer((await issue(["posts:write"])).token) } as const;
  for (const payload of [{ content: "@someone" }, { content: " " }, { content: "x".repeat(281) },
    { content: "Hi", parentId: "other" }, { content: "Hi", authorId: "other" }]) {
    assert.equal((await app.inject({ ...write, payload })).statusCode, 400);
  }
  const headers = bearer((await issue(["posts:write"])).token);
  const res = await app.inject({ ...write, headers, payload: { content: "Retry" } });
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["retry-after"], "60");
  assert.equal(posts.length, 0);
});

test("privacy, suspension, deactivation, deletion and expiry are checked on each use", async (t) => {
  const { app, issue, tokens, owner, state } = fixture(t);
  const { token } = await issue();
  const status = async () => (await app.inject({ url: prefix + "/posts", headers: bearer(token) })).statusCode;
  owner.isPrivate = true;
  assert.equal(await status(), 403);
  owner.isPrivate = false;
  owner.suspendedUntil = new Date(Date.now() + 60_000);
  assert.equal(await status(), 403);
  owner.suspendedUntil = null;
  state.deactivatedAt = new Date();
  assert.equal(await status(), 403);
  state.deactivatedAt = null;
  state.deleting = true;
  assert.equal(await status(), 403);
  state.deleting = false;
  assert.equal(await status(), 200);
  tokens[0]!.expiresAt = new Date(0);
  assert.equal(await status(), 401);
});

test("an owner can retire credentials at the cap, even while private", async (t) => {
  const { app, issue, owner, tokens } = fixture(t);
  const { credential } = await issue();
  while (tokens.length < 10) tokens.push({ ...tokens[0]!, id: randomUUID() });
  const create = { method: "POST", url: prefix + "/tokens", headers: session,
    payload: { name: "One more", scopes: ["posts:read"] } } as const;
  const full = await app.inject(create);
  assert.equal(full.statusCode, 409);
  assert.equal(full.json().error, "token_limit");
  owner.isPrivate = true;
  const revoke = await app.inject({
    method: "DELETE", url: prefix + "/tokens/" + credential.id, headers: session,
  });
  assert.equal(revoke.statusCode, 204);
  assert.equal((await app.inject(create)).statusCode, 403);
  owner.isPrivate = false;
  assert.equal((await app.inject(create)).statusCode, 201);
});

test("REST bot publication cannot bypass content checks or echo blocked text", async (t) => {
  const { app, issue, posts } = fixture(t);
  const { token } = await issue(["posts:write"]);
  const response = await app.inject({
    method: "POST", url: prefix + "/posts", headers: bearer(token),
    payload: { content: "https://cdn.pornhub.com/fixture" },
  });
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.json(), { error: "content_policy" });
  const labeled = await app.inject({
    method: "POST", url: prefix + "/posts", headers: bearer(token), payload: { content: "#NSFW example" },
  });
  assert.equal(labeled.statusCode, 400);
  assert.deepEqual(labeled.json(), { error: "content_policy" });
  assert.deepEqual(posts, []);
});

test("an unavailable token schema is never an empty list or a leaked database exception", async (t) => {
  for (const [dbCode, status, code] of [
    ["P2021", 503, "bot_setup_required"],
    ["P2022", 503, "bot_setup_required"],
    ["P1001", 500, "bot_request_failed"],
  ] as const) {
    const app = Fastify({ logger: false });
    t.after(() => app.close());
    const errors: unknown[] = [];
    registerMaintenance(app, {
      featureFlag: { findUnique: async () => null },
      errorLog: { create: async (entry) => errors.push(entry) },
    });
    const db = { botToken: { findMany: async () => {
      throw Object.assign(new Error("internal-db-detail"), { code: dbCode });
    } } };
    registerBotRoutes(app, {
      db: db as unknown as Database, redis: null, webOrigins: [origin],
      sessionInfo: async (req) => req.headers.cookie
        ? { userId: "owner", sessionId: "session-owner", sessionCreatedAt: new Date() }
        : null,
    });
    const url = prefix + "/tokens";
    assert.equal((await app.inject({ url })).statusCode, 401);
    const list = await app.inject({ url, headers: session });
    assert.equal(list.statusCode, status);
    assert.deepEqual(list.json(), { statusCode: status, error: code, message: code });
    assert.equal(list.headers["cache-control"], "private, no-store");
    assert.equal(errors.length, 1);
    assert.match(JSON.stringify(errors), new RegExp(code));
    assert.doesNotMatch(JSON.stringify(errors), /internal-db-detail|test=owner|P2021|P2022|P1001/);
  }
});

test("legacy and extended post bearers coexist after the extended issuance flag is turned off", async (t) => {
  const prior = process.env.BOT_EXTENDED_TOKENS_ENABLED;
  t.after(() => {
    if (prior === undefined) delete process.env.BOT_EXTENDED_TOKENS_ENABLED;
    else process.env.BOT_EXTENDED_TOKENS_ENABLED = prior;
  });
  const { app, issue, tokens } = fixture(t);
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "false";
  const old = await issue();
  assert.equal(Buffer.from(old.token.slice(5), "base64url").length, 32);
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "true";
  const current = await issue();
  assert.match(current.token, /^ibot_[A-Za-z0-9_-]{64}$/);
  assert.equal(Buffer.from(current.token.slice(5), "base64url").length, 48);
  assert.equal(tokens[1]?.tokenHash, createHash("sha256").update(current.token).digest("hex"));
  const me = (token: string) => app.inject({ url: prefix + "/me", headers: bearer(token) });
  assert.equal((await me(old.token)).statusCode, 200);
  assert.equal((await me(current.token)).statusCode, 200);
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "false";
  assert.equal((await me(current.token)).statusCode, 200);
  assert.equal((await me(current.token.replace("ibot_", "ibdm_"))).statusCode, 401);
  assert.equal((await me(current.token.slice(0, -1))).statusCode, 401);
});

test("issuing a token requires step-up: stale session refused, grant accepted", async (t) => {
  const stale = new Date(Date.now() - 60 * 60_000);
  const { app, tokens } = fixture(t, stale);
  const attempt = () => app.inject({
    method: "POST", url: prefix + "/tokens", headers: session,
    payload: { name: "Reader", scopes: ["posts:read"] },
  });
  const refused = await attempt();
  assert.equal(refused.statusCode, 403);
  assert.deepEqual(refused.json(), { error: "step_up_required" });
  assert.equal(tokens.length, 0);
  // Listing/revoking stay available on the stale session.
  assert.equal((await app.inject({ url: prefix + "/tokens", headers: session })).statusCode, 200);
  const { stepUpGrants } = await import("@blabber/api/lib/step-up");
  await stepUpGrants().grant("session-owner", "owner");
  assert.equal((await attempt()).statusCode, 201);
  assert.equal(tokens.length, 1);
});
