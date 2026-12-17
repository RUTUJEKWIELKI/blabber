import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, openDm, register } from "./helpers";

test("Common Room and inbox stay usable from 320px to a wide desktop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const title = page.getByRole("heading", { name: "The Common Room" });
  const doors = page.getByRole("navigation", { name: "Room shortcuts" });
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(title).toBeVisible();
    await expect(doors.getByRole("link", { name: "Spaces", exact: true })).toBeVisible();
    await expect(doors.getByRole("link", { name: "Friends", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 320, height: 780 });
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Messages", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
  const unread = page.getByRole("button", { name: "Unread", exact: true });
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("You’re all caught up.", { exact: true })).toBeVisible();
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("Common Room on a phone opens the full thread instead of an invisible mini window", async ({ browser }) => {
  const author = await newAccount(browser, "miniauthor");
  const peer = await newAccount(browser, "minipeer");
  try {
    await openDm(author.page, peer.user.username);
    const thread = author.page.url();
    await author.page.setViewportSize({ width: 390, height: 844 });
    await author.page.goto("/messages");
    await author.page.getByRole("button", { name: "Conversation actions: " + peer.user.name }).click();
    await author.page.getByRole("menuitem", { name: "Open in mini window" }).click();
    await expect(author.page.getByText("The mini window needs a wider screen. Open the full conversation here.", { exact: true })).toBeVisible();
    await expect(author.page).toHaveURL(thread);
  } finally {
    await closeAccounts(author, peer);
  }
});
