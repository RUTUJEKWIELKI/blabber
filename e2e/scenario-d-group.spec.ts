import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  conversationAction,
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
      await expect(owner.page.getByRole("heading", { name: groupName, exact: true })).toBeVisible({ timeout: 15_000 });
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
      await conversationAction(owner.page, "Conversation settings");
      const inviteSection = owner.page.getByRole("region", { name: "Invite link" });
      const generate = inviteSection.getByRole("button", { name: "Generate a new code" });
      await generate.click();
      // Read only the token, not the adjacent Copy button's label.
      const code = inviteSection.locator("p").filter({ hasText: /^Invite code:/ }).locator("span");
      await expect(code).toHaveText(/^[a-f0-9]{48}$/, { timeout: 15_000 });
      inviteCode = (await code.textContent())!.trim();
    });

    await test.step("invited joins with the code", async () => {
      await invited.page.goto("/messages");
      await invited.page.getByRole("button", { name: "Join with an invite code" }).click();
      await invited.page.getByLabel("Invite code").fill(inviteCode);
      await invited.page.getByRole("button", { name: "Join", exact: true }).click();
      await expect(invited.page).toHaveURL(owner.page.url(), { timeout: 15_000 });
      await expect(invited.page.getByRole("heading", { name: groupName, exact: true })).toBeVisible();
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
      const field = owner.page.getByRole("textbox", { name: "Announcement", exact: true });
      const settings = owner.page.getByRole("region", { name: "Conversation settings", exact: true });
      await field.fill(announcement);
      await settings.filter({ has: field }).getByRole("button", { name: "Save", exact: true }).click();
      await expect(owner.page.getByText("Settings saved.")).toBeVisible({ timeout: 15_000 });
      await conversationAction(owner.page, "Conversation settings");
      await expect(owner.page.locator("[data-conversation-announcement] summary").getByText(announcement, { exact: true })).toBeVisible({ timeout: 15_000 });

      await invited.page.goto("/messages");
      await invited.page.getByText(groupName).first().click();
      await expect(invited.page.locator("[data-conversation-announcement] summary").getByText(announcement, { exact: true })).toBeVisible({ timeout: 20_000 });
    });

    await test.step("owner removes the invited member", async () => {
      await conversationAction(owner.page, "Conversation settings");
      const members = owner.page.getByRole("region", { name: "Members" });
      const row = members.locator("li").filter({ hasText: invited.user.name }).first();
      await row.getByRole("button", { name: `Remove ${invited.user.name} from the conversation`, exact: true }).click();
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
