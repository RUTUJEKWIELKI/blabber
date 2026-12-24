import { expect, test } from "@playwright/test";

import { register, uniqueText } from "./helpers";

test("a Space can be found, reopened by URL and managed without crowding the directory", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const title = uniqueText("Fieldwork Club");
  await page.goto("/spaces");
  await page.getByRole("button", { name: "Create space", exact: true }).click();
  const form = page.locator("form").filter({ has: page.getByRole("textbox", { name: "Name", exact: true }) });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill(title);
  await form.getByRole("button", { name: "Create space", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/[?&]space=[^&]+/);
  const deepLink = page.url();
  await page.reload();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete Space", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete Space", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to spaces" }).click();
  await page.getByRole("searchbox", { name: "Search spaces" }).fill(title);
  await page.getByRole("button", { name: "Your spaces" }).click();
  const entry = page.getByRole("link", { name: "Open " + title, exact: true });
  await expect(entry).toHaveAttribute("href", new URL(deepLink).pathname + new URL(deepLink).search);
  await entry.click();
  await page.goBack();
  await expect(entry).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search spaces" })).toHaveValue(title);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
