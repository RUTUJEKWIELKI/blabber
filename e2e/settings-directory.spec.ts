import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("Settings directory jumps to a control without losing the account section or a profile draft", async ({ page }) => {
  await register(page, uniqueUser("index"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings?section=profile");

  const name = page.locator("#settings-name");
  await expect(name).toBeEnabled();
  await name.fill("Unpublished profile draft");
  await page.getByRole("tab", { name: "Account", exact: true }).click();

  const account = page.getByRole("tabpanel", { name: "Account", exact: true });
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
