import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, openDm, register } from "./helpers";

test("Mobile chat shows advanced composer tools only on request", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const peer = await newAccount(browser, "toolspeer");
  try {
    await openDm(page, peer.user.username);
    const composer = page.locator(".room-thread-composer");
    const editor = composer.getByRole("textbox", { name: "Write a message…", exact: true });
    const options = composer.getByRole("button", { name: "Options", exact: true });

    await expect(page.getByRole("button", { name: "Command palette", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Toggle theme", exact: true })).toBeHidden();
    await expect(page.getByRole("link", { name: "Back to the conversation list", exact: true })).toBeVisible();

    await editor.fill("Draft before opening the tools");
    await expect(composer.getByRole("toolbar", { name: "Text formatting" })).toBeHidden();
    await expect(composer.getByRole("button", { name: "Poll", exact: true })).toBeHidden();
    await options.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Poll", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Poll", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Poll", exact: true })).toBeHidden();
    await expect(editor).toHaveValue("Draft before opening the tools");

    await options.click();
    await page.getByRole("menuitemcheckbox", { name: "Text formatting", exact: true }).click();
    await expect(composer.getByRole("toolbar", { name: "Text formatting" })).toBeVisible();
    await expect(editor).toHaveValue("Draft before opening the tools");

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(options).toBeHidden();
    await expect(composer.getByRole("button", { name: "Poll", exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: "Back to the conversation list", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Command palette", exact: true })).toBeVisible();
  } finally {
    await closeAccounts(peer);
  }
});
