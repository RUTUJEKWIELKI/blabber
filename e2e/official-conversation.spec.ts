import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("Official updates behave like a searchable conversation but cannot be replied to", async ({ page }) => {
  await register(page, uniqueUser("official"));
  await page.goto("/messages");
  const main = page.getByRole("main");
  const official = main.getByRole("link", { name: "Official updates from incommon", exact: true });
  await expect(official).toHaveAttribute("href", "/messages/incommon");
  const unread = main.getByRole("button", { name: "Unread", exact: true });
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "true");
  await expect(official).toHaveCount(0);
  await unread.click();
  const search = main.getByRole("searchbox", { name: "Search conversations and messages…" });
  await search.fill("not-the-official-account");
  await expect(official).toHaveCount(0);
  await search.fill("@incommon");
  await expect(official).toBeVisible();

  await official.focus();
  await official.press("Enter");
  await expect(page).toHaveURL(/\/messages\/incommon\/?$/);
  const notices = main.getByRole("region", { name: "Official updates from incommon" });
  await expect(notices.getByText(/^Welcome to incommon!/)).toBeVisible();
  await expect(notices.getByRole("link", { name: "Changelog" })).toHaveAttribute("href", "/changelog");
  await expect(main.locator('textarea, [contenteditable="true"]')).toHaveCount(0);
  await page.reload();
  await expect(notices).toBeVisible();
  const back = main.getByRole("link", { name: "Back to the conversation list" });
  if (await back.isVisible()) await back.click();
  else await page.goBack();
  await expect(page).toHaveURL(/\/messages\/?$/);
  await expect(official).toBeVisible();
});
