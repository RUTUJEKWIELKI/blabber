import { expect, test } from "@playwright/test";
import { closeAccounts, messageRow, newAccount, openDm, sendChat, uniqueText } from "./helpers";

test("two accounts exchange direct messages", async ({ browser }) => {
  const alice = await newAccount(browser, "alice");
  const bob = await newAccount(browser, "bob");
  try {
    await openDm(alice.page, bob.user.username);
    const hello = uniqueText("Hello");
    await sendChat(alice.page, hello, "enter");

    await bob.page.goto("/messages");
    const incoming = bob.page.getByRole("link").filter({ hasText: hello });
    await expect(incoming).toBeVisible({ timeout: 20_000 });
    await incoming.click();
    await expect(bob.page).toHaveURL(/\/messages\//);
    await expect(messageRow(bob.page, hello)).toBeVisible();

    const reply = uniqueText("Reply");
    await sendChat(bob.page, reply, "enter");
    await expect(messageRow(alice.page, reply)).toBeVisible({ timeout: 20_000 });
  } finally {
    await closeAccounts(alice, bob);
  }
});
