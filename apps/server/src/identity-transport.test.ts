import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_PROXY_TRUST } from "@blabber/api/lib/client-ip";
import { createSharedCounter } from "@blabber/api/lib/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { ordinaryAuthRoute, registerIdentityTransport } from "./identity-transport";
import { registerOrdinaryAuthTransport } from "./ordinary-auth-transport";

const origin = "https://id.example.test";
const web = "https://incommon.example.test";
const base = "/api/auth";
const issuer = origin + base;
const tokenPath = base + "/oauth2/token";
const consentPath = base + "/oauth2/consent";
const form = "application/x-www-form-urlencoded";
async function fixture(options: { enabled?: boolean; allow?: boolean; handler?: (r: Request) => Promise<Response> } = {}) {
  const app = Fastify();
  const requests: Request[] = [];
  registerIdentityTransport(app, {
    enabled: options.enabled ?? true, apiOrigin: origin, webOrigins: [web], clientIp: () => "192.0.2.1",
    allow: async () => options.allow ?? true,
    handler: async r => { requests.push(r); return options.handler ? options.handler(r) : Response.json({ accepted: true }); },
  });
  // Exercise the real scoped wildcard registration, not a second auth bridge.
  registerOrdinaryAuthTransport(app, { trust: NO_PROXY_TRUST,
    counter: createSharedCounter({ name: "ordinary-auth-fixture", redis: null }) }, async () => ({ ordinary: true }));
  await app.ready(); return { app, requests };
}
async function close(app: FastifyInstance) { await app.close(); }

test("uses the configured issuer and retains encoded token form bytes without forwarding routing headers", async t => {
  const { app, requests } = await fixture(); t.after(() => close(app));
  const body = "client_id=test&grant_type=authorization_code&code=sample&redirect_uri=https%3A%2F%2Fapp.example%2Fcb&code_verifier=abc-._%7E";
  const res = await app.inject({ method: "POST", url: tokenPath, headers: { "content-type": form,
    host: "other.example.test", "x-forwarded-host": "other.example.test", "x-forwarded-proto": "http",
    forwarded: "for=192.0.2.99", "x-forwarded-for": "192.0.2.99" }, payload: body });
  assert.equal(res.statusCode, 200); assert.equal(requests.length, 1);
  const r = requests[0]!;
  assert.equal(r.url, origin + tokenPath); assert.equal(await r.text(), body);
  assert.equal(r.headers.get("x-forwarded-for"), "192.0.2.1");
  for (const header of ["host", "forwarded", "x-forwarded-host", "x-forwarded-proto", "content-length"]) assert.equal(r.headers.has(header), false);
  assert.match(res.headers["cache-control"] as string, /no-store/);
  assert.equal(res.headers["referrer-policy"], "no-referrer");
});

test("rejects ambiguous forms, alternate media types and ambient credentials before token exchange", async t => {
  const { app, requests } = await fixture(); t.after(() => close(app));
  for (const args of [
    { headers: { "content-type": form }, payload: "code=a&code=b" },
    { headers: { "content-type": form, cookie: "session=fixture" }, payload: "code=a" },
    { headers: { "content-type": form, authorization: "Basic fixture" }, payload: "code=a" },
    { headers: { "content-type": form, dpop: "unsupported-proof" }, payload: "code=a" },
    { url: base + "/oauth2/revoke", headers: { "content-type": form }, payload: "token=test&client_id=test&client_secret=unsolicited" },
    { headers: { "content-type": "application/json" }, payload: "{}" },
    { headers: { "content-type": form }, payload: "code=a", url: tokenPath + "?code=a" },
  ]) {
    const res = await app.inject({ method: "POST", url: tokenPath, ...args });
    assert.ok([400, 415].includes(res.statusCode));
  }
  assert.equal(requests.length, 0);
});

test("browser consent requires an exact first-party origin, JSON and a cookie context rather than a bearer", async t => {
  const { app, requests } = await fixture(); t.after(() => close(app));
  for (const origin of [undefined, "https://rp.example.test", "null"]) {
    assert.equal((await app.inject({ method: "POST", url: consentPath, headers: origin === undefined ? {} : { origin }, payload: { accept: true } })).statusCode, 403);
  }
  assert.equal((await app.inject({ method: "POST", url: consentPath, headers: { origin, authorization: "Bearer fixture" }, payload: { accept: true } })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: consentPath, headers: { origin: web, cookie: "session=fixture",
    "x-identity-consent": "fixture-ticket" }, payload: { accept: true } })).statusCode, 200);
  assert.equal(requests.length, 1); assert.equal(requests[0]!.headers.get("x-identity-consent"), "fixture-ticket");
  assert.deepEqual(await requests[0]!.json(), { accept: true });
});

test("reports only deployed metadata, with public keys and canonical issuer (no browser identity)", async t => {
  const { app, requests } = await fixture({ handler: async () => Response.json({
    issuer, authorization_endpoint: issuer + "/oauth2/authorize", token_endpoint: issuer + "/oauth2/token",
    jwks_uri: issuer + "/jwks", userinfo_endpoint: issuer + "/oauth2/userinfo",
    subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
    claims_supported: ["sub", "name", "given_name", "family_name", "email", "email_verified", "preferred_username"], introspection_endpoint: issuer + "/oauth2/introspect",
    end_session_endpoint: issuer + "/oauth2/end-session", token_endpoint_auth_methods_supported: ["none", "client_secret_basic"],
  }) }); t.after(() => close(app));
  for (const url of [base + "/.well-known/openid-configuration", "/.well-known/oauth-authorization-server/api/auth"]) {
    const res = await app.inject({ method: "GET", url, headers: { cookie: "session=fixture", authorization: "Bearer fixture" } });
    assert.equal(res.statusCode, 200);
    const data = res.json(); assert.equal(data.issuer, issuer);
    assert.deepEqual(data.grant_types_supported, ["authorization_code"]); assert.deepEqual(data.claims_supported, ["sub", "name", "given_name", "family_name"]);
    assert.deepEqual(data.token_endpoint_auth_methods_supported, ["none"]);
    for (const key of ["end_session_endpoint", "introspection_endpoint", "registration_endpoint"]) assert.equal(key in data, false);
  }
  for (const r of requests) { assert.equal(r.headers.has("cookie"), false); assert.equal(r.headers.has("authorization"), false); }
});

test("preserves separate Set-Cookie fields on browser interactions, including dates with commas", async t => {
  const cookies = ["flow=one; Path=/; HttpOnly; Secure", "session=two; Expires=Wed, 21 Oct 2037 07:28:00 GMT; HttpOnly; Secure"];
  const { app } = await fixture({ handler: async () => {
    const headers = new Headers(); for (const c of cookies) headers.append("set-cookie", c);
    return new Response(null, { status: 303, headers });
  } }); t.after(() => close(app));
  const res = await app.inject({ method: "GET", url: base + "/oauth2/authorize?client_id=test" });
  assert.equal(res.statusCode, 303); assert.deepEqual(res.headers["set-cookie"], cookies);
});

test("flag-off and shared rate limit refrain from dispatching, without hiding normal auth", async t => {
  const off = await fixture({ enabled: false }); const limited = await fixture({ allow: false });
  t.after(async () => { await Promise.all([close(off.app), close(limited.app)]); });
  for (const url of [base + "/jwks", base + "/oauth2/authorize", base + "/.well-known/openid-configuration",
    "/.well-known/oauth-authorization-server/api/auth"]) assert.equal((await off.app.inject(url)).statusCode, 404);
  assert.deepEqual((await off.app.inject(base + "/get-session")).json(), { ordinary: true });
  const denied = await limited.app.inject(base + "/jwks"); assert.equal(denied.statusCode, 429);
  assert.equal(denied.headers["retry-after"], "60"); assert.equal(off.requests.length + limited.requests.length, 0);
});

test("reserves native provider management/JWT paths, keeps ordinary routes and fences query transport", async t => {
  const { app, requests } = await fixture(); t.after(() => close(app));
  for (const path of ["/oauth2/create-client", "/oauth2/introspect", "/admin/oauth2/update-client", "/token", "/sign-jwt", "/verify-jwt"]) {
    assert.equal((await app.inject({ method: "POST", url: base + path })).statusCode, 404);
  }
  for (const path of ["/%6fauth2/create-client", "//oauth2/create-client", "/ok/../oauth2/create-client"]) assert.equal(ordinaryAuthRoute(base + path), false);
  for (const path of ["/sign-in/email", "/callback/google", "/get-session", "/passkey/verify-authentication"]) assert.equal(ordinaryAuthRoute(base + path), true);
  assert.equal((await app.inject(base + "/oauth2/authorize?state=a&state=b")).statusCode, 400);
  assert.equal((await app.inject(base + "/oauth2/userinfo?access_token=sample")).statusCode, 400);
  assert.equal((await app.inject(base + "/oauth2/userinfo")).statusCode, 401);
  assert.equal(requests.length, 0);
  assert.equal((await app.inject({ method: "GET", url: base + "/oauth2/userinfo", headers: { authorization: "Bearer fixture" } })).statusCode, 200);
});

test("ordinary auth shares a pre-handler IP quota while explicit identity routes retain their own budget", async t => {
  const app = Fastify();
  t.after(() => app.close());
  let time = 0;
  let authCalls = 0;
  let parsed = 0;
  const key = "192.0.2.31";
  const counter = createSharedCounter({ name: "ordinary-auth-preflight", redis: null, now: () => time });
  app.addHook("preValidation", async () => { parsed++; });
  registerOrdinaryAuthTransport(app, { trust: NO_PROXY_TRUST, max: 2, counter }, async () => { authCalls++; return { ok: true }; });
  registerIdentityTransport(app, {
    enabled: true, apiOrigin: origin, webOrigins: [web], clientIp: () => key,
    allow: async () => true, handler: async () => Response.json({ keys: [] }),
  });
  assert.equal((await app.inject({ url: base + "/get-session", remoteAddress: key })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: base + "/sign-up/email", remoteAddress: key, payload: {} })).statusCode, 200);
  const denied = await app.inject({ method: "POST", url: base + "/sign-in/email", remoteAddress: key,
    headers: { "x-forwarded-for": "192.0.2.99", "content-type": "application/json" }, payload: "{" });
  assert.equal(denied.statusCode, 429);
  assert.equal(denied.json().code, "RATE_LIMITED");
  assert.equal(denied.headers["retry-after"], "60");
  assert.match(String(denied.headers["cache-control"]), /no-store/);
  assert.equal(denied.headers["referrer-policy"], "no-referrer");
  assert.equal(parsed, 2);
  assert.equal(authCalls, 2);
  assert.equal((await app.inject({ url: base + "/jwks", remoteAddress: key })).statusCode, 200);
  assert.equal((await app.inject({ url: base + "/get-session", remoteAddress: "192.0.2.32" })).statusCode, 200);
  time += 60_001;
  assert.equal((await app.inject({ url: base + "/get-session", remoteAddress: key })).statusCode, 200);
  assert.equal(authCalls, 4);
});
