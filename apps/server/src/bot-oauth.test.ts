import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";

import type { Database } from "@blabber/db";
import Fastify from "fastify";

import { registerBotOAuthRoutes } from "./bot-oauth";
import { registerBotRoutes } from "./bots";

const apiOrigin = "https://api.example.test";
const webOrigin = "https://web.example.test";
const developer = { cookie: "test=developer", origin: webOrigin };
const member = { cookie: "test=member", origin: webOrigin };
const redirectUri = "https://reader.example.test/return";
const appsUrl = "/api/oauth/apps";
const authorizeUrl = "/api/oauth/authorize";
const form = { "content-type": "application/x-www-form-urlencoded" };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const random = () => randomBytes(32).toString("base64url");

type Expiring = { expiresAt: Date };
type RequestRow = Expiring & {
  requestHash: string; userId: string; sessionHash: string; appId: string;
  scopes: string[]; state: string; codeChallenge: string;
};
type CodeRow = Expiring & {
  codeHash: string; userId: string; appId: string; redirectUri: string;
  scopes: string[]; codeChallenge: string;
};
type TokenRow = Expiring & {
  tokenHash: string; ownerId: string; oauthAppId: string; name: string; scopes: string[];
};
type Client = { id: string; name: string; redirectUri: string; ownerId: string; createdAt: Date };

// Model only the equality + expiry predicates used to consume pending grants.
// PostgreSQL isolation and foreign-key cascades need a real migration test.
function records<T extends Expiring>() {
  const rows: (T & { id: string; createdAt: Date })[] = [];
  type Where = Partial<Omit<T, "expiresAt">> & { id?: string; expiresAt?: { lte?: Date; gt?: Date } };
  const matches = (row: typeof rows[number], where: Where) => {
    const { expiresAt, ...fields } = where;
    if (expiresAt?.gt && !(row.expiresAt > expiresAt.gt)) return false;
    if (expiresAt?.lte && !(row.expiresAt <= expiresAt.lte)) return false;
    return Object.entries(fields).every(([key, value]) => Object.hasOwn(row, key) && Reflect.get(row, key) === value);
  };
  return {
    rows,
    async create({ data }: { data: T }) {
      const row = { ...data, id: randomUUID(), createdAt: new Date() };
      rows.push(row);
      return row;
    },
    async findUnique({ where }: { where: Where }) {
      return rows.find((row) => matches(row, where)) ?? null;
    },
    async deleteMany({ where }: { where: Where }) {
      const removed = rows.filter((row) => matches(row, where));
      for (const row of removed) rows.splice(rows.indexOf(row), 1);
      return { count: removed.length };
    },
    async count({ where }: { where: Where }) {
      return rows.filter((row) => matches(row, where)).length;
    },
  };
}

function fixture(t: TestContext) {
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  const clients: Client[] = [];
  const requests = records<RequestRow>();
  const codes = records<CodeRow>();
  const tokens = records<TokenRow>();
  const privateUsers = new Set<string>();
  const publicApp = ({ id, name, redirectUri, createdAt }: Client) => ({ id, name, redirectUri, createdAt });
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    user: {
      findUnique: async ({ where: { id } }: { where: { id: string } }) =>
        ({ id, username: id, isPrivate: privateUsers.has(id), suspendedUntil: null }),
    },
    accountState: { findUnique: async () => null },
    accountDeletion: { findFirst: async () => null },
    botOAuthApp: {
      async create({ data }: { data: Omit<Client, "id" | "createdAt"> }) {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        clients.push(row);
        return publicApp(row);
      },
      async findMany({ where }: { where: { ownerId: string } }) {
        return clients.filter((row) => row.ownerId === where.ownerId).map(publicApp);
      },
      async count({ where }: { where: { ownerId: string } }) {
        return clients.filter((row) => row.ownerId === where.ownerId).length;
      },
      async findUnique({ where }: { where: { id: string } }) {
        return clients.find((row) => row.id === where.id) ?? null;
      },
      async deleteMany({ where }: { where: { id: string; ownerId: string } }) {
        const index = clients.findIndex((row) => row.id === where.id && row.ownerId === where.ownerId);
        return { count: index < 0 ? 0 : clients.splice(index, 1).length };
      },
    },
    botOAuthRequest: requests,
    botOAuthCode: codes,
    botToken: {
      ...tokens,
      async findUnique({ where }: { where: { tokenHash: string } }) {
        const row = await tokens.findUnique({ where });
        if (!row) return null;
        const client = clients.find((item) => item.id === row.oauthAppId);
        assert.ok(client);
        const { id, ownerId, createdAt, expiresAt, name, scopes } = row;
        return { id, ownerId, createdAt, expiresAt, name, scopes, oauthApp: { ownerId: client.ownerId } };
      },
    },
  };
  const sessionUser = (cookie?: string) =>
    cookie === developer.cookie ? "developer" : cookie === member.cookie ? "member" : null;
  const shared = { db: db as unknown as Database, redis: null, webOrigins: [webOrigin] };
  let sessionId = random();
  registerBotOAuthRoutes(app, {
    ...shared, apiOrigin,
    session: async (req) => {
      const userId = sessionUser(req.headers.cookie);
      return userId ? { userId, sessionId, sessionCreatedAt: new Date() } : null;
    },
  });
  registerBotRoutes(app, {
    ...shared, allowOAuth: true,
    sessionInfo: async (req) => {
      const userId = sessionUser(req.headers.cookie);
      return userId
        ? { userId, sessionId, sessionCreatedAt: new Date() }
        : null;
    },
  });
  const state = random();
  const verifier = random();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  async function register() {
    const res = await app.inject({
      method: "POST", url: appsUrl, headers: developer, payload: { name: "Reader & friends", redirectUri },
    });
    assert.equal(res.statusCode, 201);
    return res.json<{ app: { id: string } }>().app.id;
  }
  const authorize = (id: string, fields: Record<string, string> = {}) => app.inject({
    method: "GET", headers: { cookie: member.cookie },
    url: authorizeUrl + "?" + new URLSearchParams({
      response_type: "code", client_id: id, redirect_uri: redirectUri, scope: "posts:read",
      state, code_challenge_method: "S256", code_challenge: challenge, ...fields,
    }),
  });
  async function prompt(id: string, scope = "posts:read") {
    const res = await authorize(id, { scope });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["cache-control"]), /no-store/);
    assert.match(String(res.headers["content-security-policy"]), /frame-ancestors 'none'/);
    assert.match(res.body, /Reader &amp; friends/);
    const callbacks = Array.from(res.body.matchAll(/<bdi><code>([^<]+)<\/code><\/bdi>/g), (match) => match[1]);
    assert.deepEqual(callbacks, [redirectUri]);
    assert.ok(res.body.includes("@developer") && res.body.includes("@member"));
    const request = /name="request" value="([^"]+)"/.exec(res.body)?.[1];
    assert.ok(request);
    assert.equal(requests.rows.at(-1)?.requestHash, digest(request));
    assert.equal(requests.rows.at(-1)?.sessionHash, digest(sessionId));
    return request;
  }
  const decide = (request: string, decision: "allow" | "deny", origin = apiOrigin) => app.inject({
    method: "POST", url: authorizeUrl, headers: { ...form, origin, cookie: member.cookie },
    payload: new URLSearchParams({ request, decision }).toString(),
  });
  async function grant(id: string, scope?: string) {
    const request = await prompt(id, scope);
    const res = await decide(request, "allow");
    assert.equal(res.statusCode, 303);
    const callback = new URL(String(res.headers.location));
    assert.equal(callback.origin + callback.pathname, redirectUri);
    assert.equal(callback.searchParams.get("state"), state);
    assert.equal(callback.searchParams.has("access_token"), false);
    const code = callback.searchParams.get("code");
    assert.ok(code);
    assert.equal(codes.rows.at(-1)?.codeHash, digest(code));
    return code;
  }
  const exchange = (id: string, code: string, fields: Record<string, string> = {}) => app.inject({
    method: "POST", url: "/api/oauth/token", headers: form,
    payload: new URLSearchParams({
      grant_type: "authorization_code", client_id: id, redirect_uri: redirectUri,
      code, code_verifier: verifier, ...fields,
    }).toString(),
  });
  return { app, register, authorize, prompt, decide, grant, exchange, state, requests, codes, tokens,
    privateUsers, replaceSession: () => { sessionId = random(); } };
}

test("app creation requires a session and trusted web origin; only the developer can list or remove it", async (t) => {
  const { app, register } = fixture(t);
  const create = { method: "POST", url: appsUrl, payload: { name: "Reader", redirectUri } } as const;
  assert.equal((await app.inject({ ...create, headers: { origin: webOrigin } })).statusCode, 401);
  assert.equal((await app.inject({ ...create, headers: { cookie: developer.cookie } })).statusCode, 403);
  const id = await register();
  assert.equal((await app.inject({ url: appsUrl, headers: developer })).json().apps[0].id, id);
  assert.deepEqual((await app.inject({ url: appsUrl, headers: member })).json(), { apps: [] });
  const remove = { method: "DELETE", url: appsUrl + "/" + id } as const;
  assert.equal((await app.inject({ ...remove, headers: member })).statusCode, 404);
  assert.equal((await app.inject({ ...remove, headers: developer })).statusCode, 204);
  assert.deepEqual((await app.inject({ url: appsUrl, headers: developer })).json(), { apps: [] });
});

test("authorization requires the registered callback, S256 and supported scopes", async (t) => {
  const { register, authorize, requests } = fixture(t);
  const id = await register();
  const invalid: Record<string, string>[] = [
    { redirect_uri: redirectUri + "/" }, { code_challenge_method: "plain" },
    { scope: "unsupported" }, { scope: "posts:read posts:read" },
  ];
  for (const fields of invalid) {
    const res = await authorize(id, fields);
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers.location, undefined);
  }
  assert.equal(requests.rows.length, 0);
});

test("authorization denial returns only state and error; the form is single use", async (t) => {
  const { register, prompt, decide, state, codes, tokens } = fixture(t);
  const request = await prompt(await register());
  const res = await decide(request, "deny");
  assert.equal(res.statusCode, 303);
  const callback = new URL(String(res.headers.location));
  assert.deepEqual(Object.fromEntries(callback.searchParams), { state, error: "access_denied" });
  assert.equal((await decide(request, "allow")).statusCode, 400);
  assert.equal(codes.rows.length + tokens.rows.length, 0);
});

test("a decision requires the issuing session, API origin and unexpired consent", async (t) => {
  const { register, prompt, decide, requests, codes, replaceSession } = fixture(t);
  const id = await register();
  const request = await prompt(id);
  assert.equal((await decide(request, "allow", webOrigin)).statusCode, 403);
  replaceSession();
  assert.equal((await decide(request, "allow")).statusCode, 400);
  const expired = await prompt(id);
  requests.rows.at(-1)!.expiresAt = new Date(0);
  assert.equal((await decide(expired, "allow")).statusCode, 400);
  assert.equal(codes.rows.length, 0);
});

test("an approved code yields one scoped bearer for the grantor, revocable by that account", async (t) => {
  const { app, register, grant, exchange, tokens } = fixture(t);
  const id = await register();
  const code = await grant(id);
  const res = await exchange(id, code);
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers["cache-control"]), /no-store/);
  const { access_token, ...metadata } = res.json();
  assert.deepEqual(metadata, { token_type: "Bearer", expires_in: 3600, scope: "posts:read" });
  assert.match(access_token, /^ibot_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64})$/);
  const row = tokens.rows[0]!;
  assert.equal(row.tokenHash, digest(access_token));
  assert.equal(row.oauthAppId, id);
  assert.equal(row.ownerId, "member");
  assert.equal((await exchange(id, code)).statusCode, 400);
  assert.equal(tokens.rows.length, 1);
  const headers = { authorization: "Bearer " + access_token };
  const me = () => app.inject({ url: "/api/bots/v1/me", headers });
  const identity = await me();
  assert.equal(identity.statusCode, 200);
  assert.equal(identity.json().owner.id, "member");
  assert.deepEqual(identity.json().credential.scopes, ["posts:read"]);
  const write = await app.inject({
    method: "POST", url: "/api/bots/v1/posts", headers, payload: { content: "Test" },
  });
  assert.equal(write.statusCode, 403);
  const revoke = { method: "DELETE", url: "/api/bots/v1/tokens/" + row.id } as const;
  assert.equal((await app.inject({ ...revoke, headers: developer })).statusCode, 404);
  assert.equal((await app.inject({ ...revoke, headers: member })).statusCode, 204);
  assert.equal((await me()).statusCode, 401);
});

test("the approved grant is bound to the callback, app, verifier and expiry", async (t) => {
  const { register, grant, exchange, codes, tokens } = fixture(t);
  const id = await register();
  const code = await grant(id);
  const invalid: Record<string, string>[] = [
    { redirect_uri: redirectUri + "/" }, { client_id: "another-client" }, { code_verifier: random() },
  ];
  for (const fields of invalid) {
    const res = await exchange(id, code, fields);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "invalid_grant" });
  }
  const expired = await grant(id);
  codes.rows.at(-1)!.expiresAt = new Date(0);
  assert.equal((await exchange(id, expired)).statusCode, 400);
  assert.equal(tokens.rows.length, 0);
});

test("a write-only authorization cannot read posts; inactive developers cannot keep using delegated grants", async (t) => {
  const { app, register, grant, exchange, privateUsers } = fixture(t);
  const id = await register();
  const res = await exchange(id, await grant(id, "posts:write"));
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().scope, "posts:write");
  const headers = { authorization: "Bearer " + res.json().access_token };
  assert.equal((await app.inject({ url: "/api/bots/v1/posts", headers })).statusCode, 403);
  privateUsers.add("developer");
  assert.equal((await app.inject({ url: "/api/bots/v1/me", headers })).statusCode, 401);
});

test("privacy is checked again for both parties at code redemption", async (t) => {
  const { register, grant, exchange, privateUsers, tokens } = fixture(t);
  const id = await register();
  for (const user of ["developer", "member"]) {
    const code = await grant(id);
    privateUsers.add(user);
    assert.equal((await exchange(id, code)).statusCode, 400);
    privateUsers.delete(user);
  }
  assert.equal(tokens.rows.length, 0);
});

test("two simultaneous exchanges can issue only one credential in the single-use fixture", async (t) => {
  const { register, grant, exchange, tokens } = fixture(t);
  const id = await register();
  const code = await grant(id, "posts:read posts:write");
  const results = await Promise.all([exchange(id, code), exchange(id, code)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 400]);
  assert.equal(tokens.rows.length, 1);
  assert.deepEqual(tokens.rows[0]!.scopes, ["posts:read", "posts:write"]);
});

test("extended OAuth access tokens preserve the consent code format, scope, and digest storage", async (t) => {
  const prior = process.env.BOT_EXTENDED_TOKENS_ENABLED;
  t.after(() => {
    if (prior === undefined) delete process.env.BOT_EXTENDED_TOKENS_ENABLED;
    else process.env.BOT_EXTENDED_TOKENS_ENABLED = prior;
  });
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "true";
  const { app, register, grant, exchange, tokens } = fixture(t);
  const id = await register();
  const code = await grant(id);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  const response = await exchange(id, code);
  assert.equal(response.statusCode, 200);
  const { access_token, scope } = response.json();
  assert.match(access_token, /^ibot_[A-Za-z0-9_-]{64}$/);
  assert.equal(scope, "posts:read");
  assert.equal(tokens.rows[0]?.tokenHash, digest(access_token));
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "false";
  const identity = await app.inject({ url: "/api/bots/v1/me", headers: { authorization: "Bearer " + access_token } });
  assert.equal(identity.statusCode, 200);
  assert.equal(identity.json().owner.id, "member");
});
