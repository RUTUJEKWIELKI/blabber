import assert from "node:assert/strict";
import { test } from "node:test";

import { createOAuthRequest, exchangeOAuthCode, IncommonError } from "incommon.js";

const config = {
  origin: "https://api.example.test",
  clientId: "test_client",
  redirectUri: "https://app.example.test/callback",
  scopes: ["posts:read"],
};
const code = "c".repeat(43);
const secret = "ibot_" + "t".repeat(43);
const reply = { access_token: secret, token_type: "Bearer", expires_in: 3600, scope: "posts:read" };

async function exchangeInput() {
  const { state, codeVerifier } = await createOAuthRequest(config);
  const callbackUrl = config.redirectUri + "?code=" + code + "&state=" + state;
  return { ...config, state, codeVerifier, callbackUrl };
}

test("authorization URL uses independently random state and S256 verifier", async () => {
  const first = await createOAuthRequest(config);
  const next = await createOAuthRequest(config);
  assert.notEqual(first.state, next.state);
  assert.notEqual(first.codeVerifier, next.codeVerifier);
  assert.notEqual(first.codeVerifier, first.state);
  assert.match(first.state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(first.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  const url = new URL(first.authorizationUrl);
  assert.equal(url.origin + url.pathname, config.origin + "/api/oauth/authorize");
  const { code_challenge: challenge, ...params } = Object.fromEntries(url.searchParams);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(challenge, first.codeVerifier);
  assert.deepEqual(params, {
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: "posts:read",
    state: first.state,
    code_challenge_method: "S256",
  });
});

test("S256 challenge matches the RFC 7636 Appendix B test vector", async (t) => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  // Supply fixed bytes for state and verifier. The SDK still computes the
  // challenge itself; the expected value comes from the RFC, not this test.
  const chunks = [Buffer.alloc(32, 1), Buffer.from(verifier, "base64url")];
  const random = t.mock.method(globalThis.crypto, "getRandomValues", (bytes) => {
    const next = chunks.shift();
    assert.ok(next);
    assert.equal(bytes.byteLength, next.byteLength);
    bytes.set(next);
    return bytes;
  });

  const request = await createOAuthRequest(config);
  assert.equal(random.mock.callCount(), 2);
  assert.equal(request.codeVerifier, verifier);
  assert.equal(new URL(request.authorizationUrl).searchParams.get("code_challenge"), expectedChallenge);
});

test("unsafe origins, unregistered URL shapes and invalid scopes fail locally", async () => {
  for (const change of [
    { origin: "http://api.example.test" },
    { clientId: "" },
    { redirectUri: "http://app.example.test/callback" },
    { redirectUri: config.redirectUri + "#fragment" },
    { redirectUri: config.redirectUri + "?extra=1" },
    { redirectUri: "https://user:pass@app.example.test/callback" },
    { redirectUri: "https://*.example.test/callback" },
    { scopes: [] },
    { scopes: ["posts:read", "posts:read"] },
    { scopes: ["other"] },
  ]) await assert.rejects(createOAuthRequest({ ...config, ...change }), IncommonError);
  const local = await createOAuthRequest({ ...config, redirectUri: "http://127.0.0.1:8000/callback" });
  assert.equal(new URL(local.authorizationUrl).searchParams.get("redirect_uri"), "http://127.0.0.1:8000/callback");
});

test("only the correct state, exact callback, single code and saved verifier can proceed", async (t) => {
  const request = await exchangeInput();
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  for (const change of [
    { callbackUrl: config.redirectUri + "?code=" + code },
    { callbackUrl: request.callbackUrl + "&code=" + code },
    { callbackUrl: request.callbackUrl + "&state=" + request.state },
    { callbackUrl: request.callbackUrl + "#fragment" },
    { callbackUrl: request.callbackUrl.replace("/callback?", "/callback/other?") },
    { callbackUrl: request.callbackUrl.replace("app.example.test", "somewhere.example.test") },
    { codeVerifier: "" },
    { state: "different".repeat(4) },
    { timeoutMs: 0 },
  ]) await assert.rejects(exchangeOAuthCode({ ...request, ...change }), IncommonError);
  const callbackUrl = config.redirectUri + "?error=access_denied&state=" + request.state;
  await assert.rejects(exchangeOAuthCode({ ...request, callbackUrl }), { code: "access_denied" });
  assert.equal(stub.mock.callCount(), 0);
});

test("exchange sends a single form POST, no cookies, no redirect, no extra grants", async (t) => {
  const request = await exchangeInput();
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  const result = await exchangeOAuthCode(request);
  assert.deepEqual(result, { accessToken: secret, tokenType: "Bearer", expiresIn: 3600, scopes: ["posts:read"] });
  assert.equal(stub.mock.callCount(), 1);
  const [url, options] = stub.mock.calls[0].arguments;
  assert.equal(url, config.origin + "/api/oauth/token");
  assert.equal(options.method, "POST");
  assert.equal(options.credentials, "omit");
  assert.equal(options.cache, "no-store");
  assert.equal(options.redirect, "error");
  assert.equal(new Headers(options.headers).get("Content-Type"), "application/x-www-form-urlencoded");
  assert.deepEqual(Object.fromEntries(options.body), {
    client_id: config.clientId,
    code,
    code_verifier: request.codeVerifier,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
  });
});

test("unexpected tokens, lifetime and scopes cannot become grants", async (t) => {
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  for (const change of [
    { token_type: "other" },
    { access_token: "bad" },
    { expires_in: 0 },
    { scope: "posts:read posts:write" },
    { scope: "posts:write" },
  ]) {
    stub.mock.mockImplementation(async () => Response.json({ ...reply, ...change }));
    await assert.rejects(exchangeOAuthCode(await exchangeInput()), { code: "invalid_response" });
  }
});

test("errors cannot echo credentials and the exchange is never automatically retried", async (t) => {
  const request = await exchangeInput();
  const privateData = [request.codeVerifier, request.state, secret, code].join(":");
  const stub = t.mock.method(globalThis, "fetch", async () => { throw new Error(privateData); });
  await assert.rejects(exchangeOAuthCode(request), (error) => {
    assert.equal(error.code, "network_error");
    assert.equal(error.cause, undefined);
    assert.ok(!error.message.includes(privateData));
    return true;
  });
  assert.equal(stub.mock.callCount(), 1);
  stub.mock.mockImplementation(async () => Response.json({ error: privateData }, { status: 400 }));
  await assert.rejects(exchangeOAuthCode(await exchangeInput()), (error) => {
    assert.equal(error.code, "http_error");
    assert.equal(error.cause, undefined);
    assert.ok(!error.message.includes(privateData) && !JSON.stringify(error).includes(privateData));
    return true;
  });
  stub.mock.mockImplementation(async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
  await assert.rejects(exchangeOAuthCode(await exchangeInput()), { code: "invalid_grant", status: 400 });
  stub.mock.mockImplementation(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  await assert.rejects(exchangeOAuthCode(await exchangeInput()), { code: "rate_limited", retryAfterSeconds: 60 });
  assert.equal(stub.mock.callCount(), 4);
});

test("OAuth client accepts a 48-byte-format access bearer without changing the verifier contract", async (t) => {
  const extended = "ibot_" + "t".repeat(64);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...reply, access_token: extended }));
  const response = await exchangeOAuthCode(await exchangeInput());
  assert.equal(response.accessToken, extended);
});
