import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  newAccount,
  sendChat,
  uniqueText,
} from "./helpers";

/**
 * D — group conversation with three accounts: create with a member,
 * invite a third person by code, promote to admin, set an announcement,
 * remove a member.
 */
test("D: group, invite code, role, announcement, member removal", async ({ browser }) => {
  const owner = await newAccount(browser, "owner");
  const member = await newAccount(browser, "member");
  const invited = await newAccount(browser, "invited");
  const groupName = uniqueText("D group");
  try {
    await test.step("owner creates a group with member added", async () => {
      await owner.page.goto("/messages");
      await owner.page.getByRole("button", { name: "New group", exact: true }).click();
      const dialog = owner.page.getByRole("dialog", { name: "New group" });
      await dialog.getByLabel("Group name").fill(groupName);
      await dialog.getByLabel("Add members").fill(member.user.username);
      const candidate = dialog
        .getByRole("button", { name: new RegExp(member.user.name) })
        .first();
      await expect(candidate).toBeVisible({ timeout: 15_000 });
      await candidate.click();
      await dialog.getByRole("button", { name: "Create", exact: true }).click();
      await expect(owner.page).toHaveURL(/\/messages\//, { timeout: 15_000 });
      await expect(owner.page.getByText(groupName).first()).toBeVisible({ timeout: 15_000 });
    });

    await test.step("member sees the group and can write", async () => {
      await member.page.goto("/messages");
      await expect(member.page.getByText(groupName).first()).toBeVisible({ timeout: 20_000 });
      await member.page.getByText(groupName).first().click();
      await expect(member.page).toHaveURL(/\/messages\//);
      await sendChat(member.page, uniqueText("D member hello"));
    });

    let inviteCode = "";
    await test.step("owner generates an invite code in conversation settings", async () => {
      await owner.page.getByRole("button", { name: "Conversation settings" }).click();
      const inviteSection = owner.page.getByRole("region", { name: "Invite link" });
      const generate = inviteSection.getByRole("button", { name: "Generate a new code" });
      if (await generate.isVisible().catch(() => false)) await generate.click();
      await expect(inviteSection.getByText(/Invite code:/)).toBeVisible({ timeout: 15_000 });
      const text = (await inviteSection.textContent()) ?? "";
      inviteCode = text.match(/Invite code:\s*([A-Za-z0-9_-]+)/)?.[1] ?? "";
      expect(inviteCode, `invite code parsed from settings: ${text}`).not.toBe("");
    });

    await test.step("invited joins with the code", async () => {
      await invited.page.goto("/messages");
      await invited.page.getByRole("button", { name: "Join with an invite code" }).click();
      await invited.page.getByLabel("Invite code").fill(inviteCode);
      await invited.page.getByRole("button", { name: "Join", exact: true }).click();
      await expect(invited.page.getByText("Joined the conversation.")).toBeVisible({
        timeout: 15_000,
      });
      await expect(invited.page.getByText(groupName).first()).toBeVisible({ timeout: 15_000 });
    });

    await test.step("owner promotes member to admin", async () => {
      const members = owner.page.getByRole("region", { name: "Members" });
      const row = members.locator("li").filter({ hasText: member.user.name }).first();
      await row.getByRole("button", { name: "Make admin" }).click();
      await expect(owner.page.getByText("Role updated.")).toBeVisible({ timeout: 15_000 });
      await expect(row.getByText(/Admin/)).toBeVisible({ timeout: 15_000 });
      await expect(row.getByRole("button", { name: "Remove admin rights" })).toBeVisible();
    });

    const announcement = uniqueText("D announcement");
    await test.step("owner sets an announcement, everyone sees the banner", async () => {
      await owner.page.getByLabel("Announcement", { exact: true }).fill(announcement);
      await owner.page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(owner.page.getByText("Settings saved.")).toBeVisible({ timeout: 15_000 });
      await owner.page.getByRole("button", { name: "Conversation settings" }).click();
      await expect(owner.page.getByText(announcement)).toBeVisible({ timeout: 15_000 });

      await invited.page.goto("/messages");
      await invited.page.getByText(groupName).first().click();
      await expect(invited.page.getByText(announcement)).toBeVisible({ timeout: 20_000 });
    });

    await test.step("owner removes the invited member", async () => {
      await owner.page.getByRole("button", { name: "Conversation settings" }).click();
      const members = owner.page.getByRole("region", { name: "Members" });
      const row = members.locator("li").filter({ hasText: invited.user.name }).first();
      await row.getByRole("button", { name: "Remove from conversation" }).click();
      await expect(owner.page.getByText("Member removed.")).toBeVisible({ timeout: 15_000 });
      await expect(
        members.locator("li").filter({ hasText: invited.user.name }),
      ).toHaveCount(0, { timeout: 15_000 });

      await invited.page.goto("/messages");
      await expect(invited.page.getByText(groupName)).toHaveCount(0, { timeout: 15_000 });
    });
  } finally {
    await closeAccounts(owner, member, invited);
  }
});
