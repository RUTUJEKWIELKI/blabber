import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { preparePage, uniqueUser } from "./helpers";

// Identity starts disabled in production and is enabled only on the
// disposable full-regression stack. Never create accounts on a public host.
test("Sign in with Incommon: logged-out browser approves a third-party login", async ({ page, baseURL }) => {
  test.skip(process.env.INCOMMON_IDENTITY_ENABLED !== "true", "Requires the enabled identity provider on a disposable stack");
  const api = process.env.BETTER_AUTH_URL;
  if (!api || !baseURL) throw new Error("IDENTITY_LOCAL_ORIGINS_REQUIRED");
  for (const origin of [api, baseURL]) {
    const url = new URL(origin);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol !== "http:" || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("IDENTITY_LOCAL_TEST_ONLY");
    }
  }
  const developer = uniqueUser("iddev");
  const recipient = uniqueUser("iduser");
  const originHeaders = { origin: new URL(baseURL).origin, "content-type": "application/json" };
  const register = (user: ReturnType<typeof uniqueUser>) => fetch(`${api}/api/auth/sign-up/email`, {
    method: "POST", body: JSON.stringify(user), headers: originHeaders,
  });
  const dev = await register(developer);
  expect(dev.status).toBe(200);
  const developerCookie = dev.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  expect(Boolean(developerCookie)).toBe(true);
  const redirectUri = "https://rp.example.test/callback";
  const client = await fetch(`${api}/api/identity/apps`, { method: "POST", body: JSON.stringify({ name: "Garden Test", redirectUri }), headers: { ...originHeaders, cookie: developerCookie } });
  expect(client.status).toBe(201);
  const { clientId } = await client.json() as { clientId: string };
  expect((await register(recipient)).status).toBe(200);
  // The page and the API fixture have separate cookie jars; the page must
  // really authenticate, not inherit the developer's or recipient's session.
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri,
    scope: "openid profile", state, nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  await preparePage(page);
  await page.route("https://rp.example.test/**", route => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Test callback</h1>" }));
  await page.goto(`${api}/api/auth/oauth2/authorize?${query}`);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/identity/login");
  await expect(page.getByText("Garden Test", { exact: true })).toBeVisible();
  await page.locator("#email").fill(recipient.email);
  await page.locator("#password").fill(recipient.password);
  await page.locator('form button[type="submit"]').click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/identity/consent");
  await expect(page.getByText("Garden Test", { exact: true })).toBeVisible();
  await expect(page.getByText(recipient.name, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test callback" })).toBeVisible();
  const callback = new URL(page.url());
  expect(callback.origin + callback.pathname).toBe(redirectUri);
  expect(callback.searchParams.get("state")).toBe(state);
  const code = callback.searchParams.get("code");
  expect(Boolean(code)).toBe(true);
  // Node's fetch has no browser cookies and uses the real form token endpoint.
  const token = await fetch(`${api}/api/auth/oauth2/token`, { method: "POST", body: new URLSearchParams({
    grant_type: "authorization_code", client_id: clientId, redirect_uri: redirectUri, code: code!, code_verifier: verifier,
  }) });
  expect(token.status).toBe(200);
  const { id_token, access_token } = await token.json() as { id_token: string; access_token: string };
  expect(Boolean(id_token && access_token)).toBe(true);
});
