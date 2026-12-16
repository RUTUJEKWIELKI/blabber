import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

// Never persist an issuance response in CI trace, screenshot or video.
test.use({ trace: "off", screenshot: "off", video: "off" });

test("account: issue and revoke a read-only bot; preserve separate feed sorts", async ({ page }) => {
  await register(page, uniqueUser("bot"));
  // /home renders briefly while the new account's interests are loading.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);

  // The token is not needed to manage the credential. Replace only the
  // returned secret before rendering so even failure DOM snapshots are safe.
  let issued = false;
  await page.route("**/api/bots/v1/tokens", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ maxRedirects: 0 });
    if (response.status() !== 201) return route.fulfill({ status: response.status(), json: {} });
    const data = await response.json();
    issued = /^ibot_[A-Za-z0-9_-]{43}$/.test(data.token);
    await route.fulfill({ response, json: { credential: data.credential, token: "ibot_" + "x".repeat(43) } });
  });

  await page.goto("/settings?section=account");
  const bots = page.getByRole("region", { name: "Bot API" });
  await bots.getByLabel("Token name").fill("Feed reader");
  await expect(bots.getByLabel("Read my public posts")).toBeChecked();
  await expect(bots.getByLabel("Publish publicly as me")).not.toBeChecked();
  await bots.getByRole("button", { name: "Create token" }).click();
  await expect(bots.getByText(/Save this token securely/)).toBeVisible();
  expect(issued).toBe(true);
  await bots.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await bots.getByRole("button", { name: "Revoke Feed reader" }).click();
  await expect(bots.getByText(/Save this token securely/)).toHaveCount(0);
  await bots.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(bots.getByText("No active bot tokens.")).toBeVisible();

  await page.goto("/home");
  const filters = page.getByRole("button", { name: "Filter posts", exact: true });
  const sort = page.locator("#feed-sort");
  await filters.click();
  await expect(sort).toHaveText("Recommended");
  await sort.click();
  await page.getByRole("option", { name: "Top", exact: true }).click();
  await page.getByRole("tab", { name: "Following", exact: true }).click();
  await filters.click();
  await expect(sort).toHaveText("Latest");
  await sort.click();
  await expect(page.getByRole("option", { name: "Recommended" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "For you", exact: true }).click();
  await filters.click();
  await expect(sort).toHaveText("Top");
});
