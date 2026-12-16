import { expect, test, type Page } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

// Never persist an issuance response in CI trace, screenshot or video.
test.use({ trace: "off", screenshot: "off", video: "off" });

const placeholderToken = "ibot_" + "x".repeat(43);

async function protectIssuance(page: Page) {
  // The token is not needed to manage the credential. Replace only the
  // returned secret before rendering so even failure DOM snapshots are safe.
  let issuedScopes: string[] | null = null;
  await page.route("**/api/bots/v1/tokens", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ maxRedirects: 0 });
    if (response.status() !== 201) return route.fulfill({ status: response.status(), json: {} });
    const data = await response.json();
    if (/^ibot_[A-Za-z0-9_-]{43}$/.test(data.token)) issuedScopes = data.credential.scopes;
    await route.fulfill({ response, json: { credential: data.credential, token: placeholderToken } });
  });
  return () => issuedScopes;
}

test("account: issue and revoke a read-only bot; preserve separate feed sorts", async ({ page }) => {
  await register(page, uniqueUser("bot"));
  // /home renders briefly while the new account's interests are loading.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);

  const issuedScopes = await protectIssuance(page);
  await page.goto("/settings?section=account");
  const bots = page.getByRole("region", { name: "Bot API" });
  await bots.getByLabel("Token name").fill("Feed reader");
  await expect(bots.getByLabel("Read my public posts")).toBeChecked();
  await expect(bots.getByLabel("Publish publicly as me")).not.toBeChecked();
  await bots.getByRole("button", { name: "Create token" }).click();
  await expect(bots.getByText(/Save this token securely/)).toBeVisible();
  expect(issuedScopes()).toEqual(["posts:read"]);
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

test("developers: publishing requires consent and a one-time token can be copied while masked", async ({ page }) => {
  await register(page, uniqueUser("dev"));
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);

  const issuedScopes = await protectIssuance(page);
  await page.goto("/settings?section=account");
  await page.getByRole("tabpanel").getByRole("link", { name: "Developer settings" }).click();
  await expect(page).toHaveURL(/\/developers$/);
  await expect(page.getByRole("heading", { name: "API reference" })).toBeVisible();
  const bots = page.getByRole("region", { name: "Bot API" });
  const read = bots.getByLabel("Read my public posts");
  const write = bots.getByLabel("Publish publicly as me");
  const consent = bots.getByLabel("I understand this bot can post publicly as me.");
  const create = bots.getByRole("button", { name: "Create token" });
  await bots.getByLabel("Token name").fill("Publisher");
  await expect(read).toBeChecked();
  await expect(write).not.toBeChecked();
  await read.uncheck();
  await expect(create).toBeDisabled();
  await write.check();
  await expect(create).toBeDisabled();
  await consent.check();
  await expect(create).toBeEnabled();
  await write.uncheck();
  await write.check();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await create.click();
  await expect(bots.getByText(/Save this token securely/)).toBeVisible();
  expect(issuedScopes()).toEqual(["posts:write"]);

  // No OS clipboard access: only report whether the synthetic value matched.
  await page.evaluate((expected) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copiedPlaceholder = String(value === expected);
        },
      },
    });
  }, placeholderToken);
  const placeholder = bots.getByText(placeholderToken, { exact: true });
  await expect(placeholder).toHaveCount(0);
  await bots.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied-placeholder", "true");
  await bots.getByRole("button", { name: "Reveal token" }).click();
  await expect(placeholder).toBeVisible();
  await bots.getByRole("button", { name: "Close", exact: true }).click();
  await expect(placeholder).toHaveCount(0);
  await expect(read).toBeChecked();
  await expect(write).not.toBeChecked();
  await bots.getByText("Test your connection", { exact: true }).click();
  await expect(bots.locator("pre")).toContainText("/api/bots/v1/me");
  await expect(bots.locator("pre")).not.toContainText(placeholderToken);

  await page.reload();
  const revoke = bots.getByRole("button", { name: "Revoke Publisher" });
  await revoke.click();
  await bots.getByRole("button", { name: "Cancel", exact: true }).click();
  await revoke.click();
  await bots.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(bots.getByText("No active bot tokens.")).toBeVisible();
});
