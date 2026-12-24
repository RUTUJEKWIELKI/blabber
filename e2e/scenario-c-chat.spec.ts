import { expect, test } from "@playwright/test";

import {
  PNG_1X1,
  closeAccounts,
  gotoProfile,
  messageMenuAction,
  messageRow,
  newAccount,
  openDm,
  sendChat,
  uniqueText,
} from "./helpers";

/**
 * C — direct messages between two accounts: text, photo upload,
 * reaction, read receipt, edit, delete, offline/online reconnect and
 * blocking. Photo upload needs S3/MinIO configured on the server.
 */
test("C: DM, photo, reaction, read receipt, edit, delete, reconnect, block", async ({
  browser,
}) => {
  const alice = await newAccount(browser, "alice");
  const bob = await newAccount(browser, "bob");
  try {
    await openDm(alice.page, bob.user.username);
    const dmUrl = alice.page.url();

    const hello = uniqueText("C hello");
    await test.step("alice sends a DM, bob receives it live", async () => {
      await sendChat(alice.page, hello);
      await bob.page.goto("/messages");
      await expect(bob.page.getByText(hello)).toBeVisible({ timeout: 20_000 });
      await bob.page.getByText(hello).first().click();
      await expect(bob.page).toHaveURL(/\/messages\//);
      await expect(messageRow(bob.page, hello)).toBeVisible();
    });

    await test.step("alice sees the read receipt", async () => {
      await expect(alice.page.getByText("Seen", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step("bob reacts to the message", async () => {
      const direct = messageRow(bob.page, hello).getByRole("button", { name: "React", exact: true });
      if (await direct.isVisible()) await direct.click();
      else await messageMenuAction(bob.page, hello, "React");
      await bob.page
        .getByRole("group", { name: "React" })
        .getByRole("button", { name: "❤️" })
        .click();
      await expect(
        messageRow(bob.page, hello).getByRole("button", { name: /❤️/ }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        messageRow(alice.page, hello).getByRole("button", { name: /❤️/ }),
      ).toBeVisible({ timeout: 20_000 });
    });

    await test.step("alice uploads a photo", async () => {
      const input = alice.page.locator('input[type="file"][aria-label="Attach a file"]');
      await input.setInputFiles({ name: "e2e.png", mimeType: "image/png", buffer: PNG_1X1 });
      // Attachment is staged first; Send uploads it (chat composer).
      await expect(alice.page.getByText("e2e.png")).toBeVisible();
      await alice.page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(alice.page.getByRole("img", { name: "e2e.png", exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(bob.page.getByRole("img", { name: "e2e.png", exact: true })).toBeVisible({
        timeout: 20_000,
      });
    });

    const edited = uniqueText("C edited");
    await test.step("alice edits her message, bob sees the new text", async () => {
      await messageMenuAction(alice.page, hello, "Edit message");
      const editor = alice.page.getByLabel("Edit message");
      await editor.fill(edited);
      await alice.page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(messageRow(alice.page, edited)).toBeVisible({
        timeout: 15_000,
      });
      await expect(messageRow(bob.page, edited)).toBeVisible({
        timeout: 20_000,
      });
    });

    await test.step("alice deletes the message for everyone", async () => {
      await messageMenuAction(alice.page, edited, "Delete message");
      await expect(alice.page.getByText("Delete this message for everyone?")).toBeVisible();
      await alice.page.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(alice.page.getByText("This message was deleted.")).toBeVisible({
        timeout: 15_000,
      });
      await expect(bob.page.getByText("This message was deleted.")).toBeVisible({
        timeout: 20_000,
      });
    });

    const offlineText = uniqueText("C after reconnect");
    await test.step("bob goes offline and back; the thread reconnects", async () => {
      await bob.context.setOffline(true);
      await sendChat(alice.page, offlineText);
      await bob.context.setOffline(false);
      await expect(messageRow(bob.page, offlineText)).toBeVisible({
        timeout: 30_000,
      });
      // No duplicate after reconnect (SSE + polling dedup).
      await expect(messageRow(bob.page, offlineText)).toHaveCount(1);
    });

    await test.step("bob blocks alice; alice can no longer reach him", async () => {
      await gotoProfile(bob.page, alice.user.username);
      await bob.page.getByRole("button", { name: "Block", exact: true }).click();
      await expect(bob.page.getByText(`Blocked ${alice.user.name}`)).toBeVisible({
        timeout: 15_000,
      });
      await expect(bob.page.getByRole("heading", { name: "Profile not found" })).toBeVisible();
      await bob.page.goto("/settings?section=safety#settings-safety-blocked");
      const summary = bob.page.locator("#settings-safety-blocked");
      await expect(summary).toContainText("Blocked people");
      // The redesigned safety panel uses separate, initially closed native
      // disclosures. Expand the relevant list before accessing its controls.
      const roster = bob.page.locator("details").filter({ has: summary });
      await expect(roster).not.toHaveAttribute("open", "");
      await summary.click();
      await expect(roster).toHaveAttribute("open", "");
      const blockedAccount = roster.getByRole("listitem").filter({ hasText: alice.user.name });
      await expect(blockedAccount).toHaveCount(1);
      await expect(blockedAccount.getByRole("button", { name: `Unblock: ${alice.user.name}`, exact: true })).toBeVisible();

      await alice.page.goto(dmUrl);
      const blockedText = uniqueText("C should not arrive");
      await alice.page.getByPlaceholder("Write a message…").fill(blockedText);
      await alice.page.getByRole("button", { name: "Send", exact: true }).click();
      // Either an explicit error, or the message never lands for bob.
      await bob.page.goto("/messages");
      await bob.page.waitForTimeout(3_000);
      await expect(bob.page.getByText(blockedText)).toHaveCount(0);
    });
  } finally {
    await closeAccounts(alice, bob);
  }
});

/**
 * C2 — voice message with the fake microphone. Chromium-only: the fake
 * media flags live in the chromium/mobile projects (playwright.config).
 */
test("C2: voice message with fake audio", async ({ browser }, testInfo) => {
  test.skip(
    !["chromium", "mobile"].includes(testInfo.project.name),
    "fake microphone flags (--use-fake-device-for-media-stream) are Chromium-only",
  );
  const alice = await newAccount(browser, "voicea");
  const bob = await newAccount(browser, "voiceb");
  try {
    await openDm(alice.page, bob.user.username);
    await alice.page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(alice.page.getByText(/Recording…/)).toBeVisible({ timeout: 15_000 });
    await alice.page.waitForTimeout(1_500);
    await alice.page.getByRole("button", { name: "Stop and send" }).click();

    const audio = alice.page.getByLabel("Voice message").last();
    await expect(audio).toBeVisible({ timeout: 20_000 });

    await bob.page.goto("/messages");
    await expect(bob.page.getByText("Voice message").first()).toBeVisible({ timeout: 20_000 });
    await bob.page.getByText("Voice message").first().click();
    await expect(bob.page.getByLabel("Voice message").last()).toBeVisible({ timeout: 20_000 });
  } finally {
    await closeAccounts(alice, bob);
  }
});
