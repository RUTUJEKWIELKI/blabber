import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("Settings directory jumps to a control without losing the account section or a profile draft", async ({ page }) => {
  await register(page, uniqueUser("index"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  const directory = page.getByRole("navigation", { name: "Settings sections" });
  await expect(directory.getByRole("link")).toHaveCount(6);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  const links = await directory.locator("a").evaluateAll((nodes) =>
    nodes.map((node) => ({ height: node.getBoundingClientRect().height, href: node.getAttribute("href") })),
  );
  expect(links.every((link) => link.height >= 44 && link.href?.startsWith("/settings?section="))).toBe(true);
  await directory.getByRole("link", { name: "Profile", exact: true }).click();

  const name = page.locator("#settings-name");
  await expect(name).toBeEnabled();
  await name.fill("Unpublished profile draft");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(directory.getByRole("link", { name: "Profile", exact: true })).toBeFocused();
  await directory.getByRole("link", { name: "Account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Account", exact: true, level: 1 })).toBeFocused();
  await page.goBack();
  await expect(directory.getByRole("link", { name: "Account", exact: true })).toBeFocused();
  await page.goForward();
  await expect(directory).toBeHidden();

  const account = page.locator("#settings-panel-account");
  const index = account.locator("details.settings-directory");
  await index.locator("summary").click();
  const destinations = index.getByRole("link");
  await expect(destinations).toHaveCount(6);
  for (const link of await destinations.all()) {
    const fragment = await link.getAttribute("href");
    expect(fragment).toMatch(/^#settings-account-/);
    await expect(account.locator(fragment!)).toHaveCount(1);
  }
  await index.getByRole("link", { name: "Passkeys", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?section=account#settings-account-passkeys$/);
  await expect(account.getByRole("heading", { name: "Passkeys", exact: true })).toBeFocused();
  await expect(account).toBeVisible();

  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => index.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(name).toHaveValue("Unpublished profile draft");
  await expect(page).toHaveURL(/\/settings\?section=profile$/);
});

test("Settings search finds real controls, supports keyboard navigation and preserves the profile draft", async ({ page }) => {
  await register(page, uniqueUser("prefssearch"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await search.fill("not-a-setting-1234");
  await expect(page.getByText("No matching settings. Try another word.")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.fill("Passkeys");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/settings\?section=account#settings-account-passkeys$/);
  await expect(page.getByRole("heading", { name: "Passkeys", exact: true })).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  const name = page.locator("#settings-name");
  await expect(name).toBeEnabled();
  await name.fill("Draft preserved through search");
  await search.fill("2FA");
  await search.press("Enter");
  await expect(page).toHaveURL(/#settings-security-two-factor$/);
  await expect(page.locator("#settings-security-two-factor")).toBeFocused();
  // Repeating the same destination must refocus it, even with no URL change.
  await search.fill("2FA");
  await search.press("Enter");
  await expect(page.locator("#settings-security-two-factor")).toBeFocused();
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(name).toHaveValue("Draft preserved through search");
});
