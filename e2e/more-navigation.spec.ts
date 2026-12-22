import { expect, test } from "@playwright/test";

import { register } from "./helpers";

test("More can find visible destinations without adding a top navigation control", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);

  const dialog = page.getByRole("dialog", { name: "More destinations", exact: true });
  const filter = dialog.getByRole("searchbox", { name: "Find a section", exact: true });
  const more = page.getByRole("button", { name: "More", exact: true });

  await expect(page.getByRole("searchbox", { name: "Find a section", exact: true })).toBeHidden();
  const paletteName = "Command palette";
  await expect(page.getByRole("button", { name: paletteName, exact: true })).toBeHidden();
  await more.click();
  await dialog.getByRole("button", { name: paletteName, exact: true }).click();
  await expect(page.getByRole("dialog", { name: paletteName, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await more.click();
  await expect(dialog.getByRole("link", { name: "Bookmarks", exact: true })).toBeVisible();
  await filter.fill("OAuth");
  await expect(dialog.getByRole("link", { name: "OAuth apps", exact: true })).toHaveAttribute("href", "/apps");
  await filter.fill("BooKmarks");
  await expect(dialog.getByRole("link", { name: "Bookmarks", exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Drafts", exact: true })).toBeHidden();
  await filter.fill("admin");
  await expect(dialog.getByRole("status")).toHaveText("No results for that phrase.");
  await expect(dialog.getByRole("link", { name: "Admin", exact: true })).toBeHidden();
  await filter.fill("account");
  await expect(dialog.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Developer settings", exact: true })).toBeVisible();

  await filter.fill("developer settings");
  await filter.press("Enter");
  await expect(page).toHaveURL(/\/developers(?:[/?#]|$)/);
  await expect(dialog).toBeHidden();

  await page.setViewportSize({ width: 1366, height: 800 });
  await more.click();
  await expect(filter).toHaveValue("");
  await expect(dialog.getByRole("link", { name: "Developer settings", exact: true })).toHaveAttribute("aria-current", "page");
  await filter.fill("personalize");
  await expect(dialog.getByRole("link", { name: "Personalize", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(more).toBeFocused();
});
