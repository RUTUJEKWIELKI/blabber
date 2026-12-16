import { createHash, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import { newContext, register, uniqueUser } from "./helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("registered app uses consent and PKCE; removing the app revokes access", async ({ browser, page, request }) => {
  test.skip(process.env.BOT_OAUTH_ENABLED !== "true", "The test server must opt into Bot OAuth");
  const api = "http://localhost:3000";
  const redirectUri = "http://localhost:3001/oauth-test-callback";
  const developer = uniqueUser("oauthdev");
  const grantingUser = uniqueUser("oauthuser");
  await register(page, developer);
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await page.goto("/settings?section=account");
  const apps = page.getByRole("region", { name: "OAuth apps" });
  await apps.getByLabel("App name").fill("Read-only verifier");
  await apps.getByLabel("Callback URL").fill(redirectUri);
  const registration = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/oauth/apps" && response.request().method() === "POST");
  await apps.getByRole("button", { name: "Register app" }).click();
  const response = await registration;
  const error = response.ok() ? "" : (await response.json().catch(() => null))?.error;
  expect(response.status(), "OAuth registration: " + String(error ?? "")).toBe(201);
  const entry = apps.getByRole("listitem").filter({ hasText: "Read-only verifier" });
  await expect(entry).toBeVisible();
  const clientId = (await entry.locator("code").innerText()).trim();
  expect(clientId.length).toBeGreaterThan(0);

  const grantContext = await newContext(browser, { baseURL: "http://localhost:3001" });
  try {
    const grantPage = await grantContext.newPage();
    await register(grantPage, grantingUser);
    await grantPage.getByRole("button", { name: "Skip for now", exact: true }).click();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    const authorize = new URL("/api/oauth/authorize", api);
    authorize.search = new URLSearchParams({
      response_type: "code", client_id: clientId, redirect_uri: redirectUri,
      scope: "posts:read", state, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();

    let code: string | null = null;
    let stateMatches = false;
    await grantPage.route(redirectUri + "?**", async (route) => {
      const result = new URL(route.request().url());
      code = result.searchParams.get("code");
      stateMatches = result.searchParams.get("state") === state;
      await route.fulfill({ contentType: "text/plain", body: "Callback received" });
    });
    await grantPage.goto(authorize.href);
    await expect(grantPage.getByRole("heading", { name: "Allow access to your incommon account?" })).toBeVisible();
    await expect(grantPage.getByText("@" + grantingUser.username, { exact: true })).toBeVisible();
    await grantPage.getByRole("button", { name: "Allow access", exact: true }).click();
    await expect(grantPage.getByText("Callback received", { exact: true })).toBeVisible();
    expect(stateMatches && typeof code === "string").toBe(true);
    const tokenResponse = await request.post(api + "/api/oauth/token", { form: {
      grant_type: "authorization_code", client_id: clientId,
      redirect_uri: redirectUri, code: code ?? "", code_verifier: verifier,
    }, maxRedirects: 0 });
    expect(tokenResponse.status()).toBe(200);
    const { access_token: token, scope } = await tokenResponse.json();
    expect(typeof token === "string" && /^ibot_[A-Za-z0-9_-]{43}$/.test(token)).toBe(true);
    expect(scope).toBe("posts:read");
    const headers = { Authorization: "Bearer " + token };
    const me = await request.get(api + "/api/bots/v1/me", { headers });
    expect(me.status()).toBe(200);
    expect((await me.json()).owner.username).toBe(grantingUser.username);

    await entry.getByRole("button", { name: "Remove app", exact: true }).click();
    await entry.getByRole("button", { name: "Remove app", exact: true }).click();
    await expect(entry).toHaveCount(0);
    expect((await request.get(api + "/api/bots/v1/me", { headers })).status()).toBe(401);
  } finally {
    await grantContext.close();
  }
});
