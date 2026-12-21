import { expect, test } from "@playwright/test";

import { closeAccounts, messageRow, newAccount, openDm, register, sendChat, uniqueText } from "./helpers";

test("Chat reaction picker preserves keyboard focus on narrow and wide layouts", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const peer = await newAccount(browser, "reactionpeer");
  try {
    await openDm(page, peer.user.username);
    const text = uniqueText("Keyboard reaction");
    await sendChat(page, text);
    const row = messageRow(page, text);
    const picker = page.getByRole("dialog", { name: "React", exact: true });
    const first = picker.getByRole("button", { name: "React with ❤️", exact: true });
    const last = picker.getByRole("button", { name: "React with 👀", exact: true });
    const more = row.getByRole("button", { name: "More options", exact: true });
    const direct = row.getByRole("button", { name: "React", exact: true });

    async function openFromMore() {
      await more.focus();
      await more.press("Enter");
      const menu = page.getByRole("menu", { name: "Message actions", exact: true });
      const react = menu.getByRole("menuitem", { name: "React", exact: true });
      await expect(react).toBeFocused();
      await react.press("Enter");
      await expect(menu).toBeHidden();
      await expect(first).toBeFocused();
    }

    await expect(direct).toBeHidden();
    await openFromMore();
    await first.press("End");
    await expect(last).toBeFocused();
    await last.press("Escape");
    await expect(picker).toBeHidden();
    await expect(more).toBeFocused();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await openFromMore();
    await first.press("Enter");
    await expect(picker).toBeHidden();
    await expect(more).toBeFocused();
    await expect(row.getByRole("button", { name: /React with ❤️/ })).toHaveAttribute("aria-pressed", "true");

    if (!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches))) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(direct).toBeVisible();
      await direct.focus();
      await direct.press("Enter");
      await expect(first).toBeFocused();
      await expect(direct).toHaveAttribute("aria-expanded", "true");
      await first.press("Escape");
      await expect(picker).toBeHidden();
      await expect(direct).toBeFocused();
    }
  } finally {
    await closeAccounts(peer);
  }
});
