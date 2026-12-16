import { expect, test } from "@playwright/test";
import { closeAccounts, gotoProfile, messageRow, newAccount, openDm, sendChat, uniqueText } from "./helpers";

test("DM delivery, reconnect and block enforcement", {
  tag: ["@p0-reconnect", "@p0-block"],
}, async ({ browser }) => {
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
    const thread = bob.page.url();

    const reply = uniqueText("Reply");
    await sendChat(bob.page, reply, "enter");
    await expect(messageRow(alice.page, reply)).toBeVisible({ timeout: 20_000 });

    const catchUp = uniqueText("During disconnect");
    await test.step("missed messages are reconciled exactly once without reloading", async () => {
      await bob.context.setOffline(true);
      try {
        await expect.poll(() => bob.page.evaluate(() => navigator.onLine)).toBe(false);
        await sendChat(alice.page, catchUp);
      } finally {
        await bob.context.setOffline(false);
      }
      await expect(messageRow(bob.page, catchUp)).toHaveCount(1, { timeout: 30_000 });
    });

    await test.step("block a sender who already has this conversation open", async () => {
      await gotoProfile(bob.page, alice.user.username);
      await bob.page.getByRole("button", { name: "Block", exact: true }).click();
      await expect(bob.page.getByText(`Blocked ${alice.user.name}`)).toBeVisible();

      // An empty inbox alone could be a stale client. Assert the server's
      // answer for this exact mutation, even when typing shares the batch.
      const blockedText = uniqueText("Blocked send");
      const editor = alice.page.getByRole("textbox", { name: "Write a message…", exact: true });
      await editor.fill(blockedText);
      const send = alice.page.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname.includes("chat.sendMessage"),
      );
      await editor.press("Enter");
      const response = await send;
      const methods = new URL(response.url()).pathname.split("/").at(-1)!.split(",");
      const result = await response.json();
      const entry = Array.isArray(result) ? result[methods.indexOf("chat.sendMessage")] : result;
      expect(entry?.error?.data?.code).toBe("FORBIDDEN");

      await bob.page.goto(thread);
      await expect(messageRow(bob.page, catchUp)).toHaveCount(1);
      await expect(messageRow(bob.page, blockedText)).toHaveCount(0);
    });
  } finally {
    await closeAccounts(alice, bob);
  }
});
