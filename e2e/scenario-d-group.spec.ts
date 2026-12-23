import { expect, test, type Page } from "@playwright/test";

import {
  closeAccounts,
  conversationAction,
  messageRow,
  newAccount,
  sendChat,
  uniqueText,
} from "./helpers";

// A negative DOM assertion on an empty page can pass before the inbox
// loads. Wait for the authenticated request query before checking absence.
async function openInbox(page: Page) {
  // Discard any background refetch from the previous inbox. It belongs to
  // the old document and can finish while the new navigation is starting.
  await page.goto("about:blank");
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().includes("groupInvitations.list") && r.request().method() === "GET"),
    page.goto("/messages"),
  ]);
  expect(response.ok()).toBe(true);
  const payload = await response.json();
  for (const result of Array.isArray(payload) ? payload : [payload]) {
    expect(result).not.toHaveProperty("error");
  }
  await expect(page.getByRole("button", { name: "Create", exact: true })).toBeVisible();
}

function requests(page: Page) {
  return page.getByRole("region", { name: "Group and channel invitations", exact: true });
}

async function allowInvitations(page: Page) {
  // Complete the recipient's setup through the real Account settings
  // before the sender and other test accounts open their own contexts.
  await page.bringToFront();
  await page.goto("/settings?section=account");
  const account = page.locator("#settings-panel-account");
  const choice = account.getByRole("group", { name: "Who can invite me to groups and channels?", exact: true });
  const option = (name: string) => choice.getByRole("button", { name, exact: true });
  const pressed = (name: string) => option(name).evaluateAll(
    options => options.map(button => button.getAttribute("aria-pressed")),
  );
  await expect.poll(() => pressed("Mutual follows")).toEqual(["true"]);
  await expect.poll(() => pressed("Everyone")).toEqual(["false"]);
  const saved = page.waitForResponse(
    response => response.request().method() === "POST" && new URL(response.url()).pathname
      .replace(/^\/trpc\//, "").split(",").includes("account.setGroupInvitePreference"),
    { timeout: 15_000 },
  );
  const [response] = await Promise.all([saved, option("Everyone").press("Enter", { timeout: 15_000 })]);
  expect(response.ok()).toBe(true);
  await expect.poll(() => pressed("Everyone")).toEqual(["true"]);

  // A fresh document must read the persisted choice back from the server.
  await page.reload();
  await expect.poll(() => pressed("Everyone")).toEqual(["true"]);
}

/**
 * D — three accounts: direct invitation, recipient consent, voluntary
 * invite-code join, promotion to admin, announcement and member removal.
 */
test("D: group, invite code, role, announcement, member removal", async ({ browser }) => {
  const member = await newAccount(browser, "member");
  const accounts = [member];
  const groupName = uniqueText("D group");
  const privateMessage = uniqueText("D members-only message");
  try {
    await test.step("a new account opts in to receiving group and channel invitations", async () => {
      await allowInvitations(member.page);
    });
    const owner = await newAccount(browser, "owner");
    accounts.push(owner);
    const invited = await newAccount(browser, "invited");
    accounts.push(invited);

    await test.step("owner creates the group and requests both people", async () => {
      await owner.page.goto("/messages");
      await owner.page.getByRole("button", { name: "Create", exact: true }).click();
      await owner.page.getByRole("menuitem", { name: "New group", exact: true }).click();
      const dialog = owner.page.getByRole("dialog", { name: "New group" });
      await dialog.getByLabel("Group name").fill(groupName);
      for (const person of [member, invited]) {
        await dialog.getByLabel("Invite people", { exact: true }).fill(person.user.username);
        const candidate = dialog.getByRole("button", { name: new RegExp(person.user.name), pressed: false });
        await expect(candidate).toBeVisible();
        await candidate.click();
      }
      await dialog.getByRole("button", { name: "Create", exact: true }).click();
      await expect(owner.page).toHaveURL(/\/messages\//, { timeout: 15_000 });
      await expect(owner.page.getByRole("heading", { name: groupName, exact: true })).toBeVisible({ timeout: 15_000 });
      await sendChat(owner.page, privateMessage);
    });

    await test.step("the default prevents group membership and requests from a stranger", async () => {
      await openInbox(invited.page);
      await expect(invited.page.getByRole("link", { name: groupName })).toHaveCount(0);
      await expect(requests(invited.page)).toHaveCount(0);
    });

    await test.step("even after opting in, the recipient must accept before writing", async () => {
      await openInbox(member.page);
      const request = requests(member.page).getByRole("listitem").filter({ hasText: groupName });
      await expect(request).toBeVisible();
      await expect(member.page.getByText(privateMessage, { exact: true })).toHaveCount(0);
      await expect(member.page.getByRole("link", { name: groupName })).toHaveCount(0);
      await request.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(request).toHaveCount(0);
      await openInbox(member.page);
      await member.page.getByRole("link", { name: groupName }).click();
      await expect(member.page).toHaveURL(owner.page.url());
      await expect(messageRow(member.page, privateMessage)).toBeVisible();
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
      await invited.page.getByRole("button", { name: "Create", exact: true }).click();
      await invited.page.getByRole("menuitem", { name: "Join with an invite code", exact: true }).click();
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

      await openInbox(invited.page);
      await expect(invited.page.getByRole("link", { name: groupName })).toHaveCount(0);
    });
  } finally {
    await closeAccounts(...accounts);
  }
});

test("D: declining a private channel request never subscribes the recipient", async ({ browser }) => {
  const guest = await newAccount(browser, "changuest");
  const accounts = [guest];
  const name = uniqueText("D private channel");
  try {
    await allowInvitations(guest.page);
    const owner = await newAccount(browser, "chanowner");
    accounts.push(owner);
    await owner.page.goto("/messages");
    await owner.page.getByRole("button", { name: "Create", exact: true }).click();
    await owner.page.getByRole("menuitem", { name: "New channel", exact: true }).click();
    const dialog = owner.page.getByRole("dialog", { name: "New channel", exact: true });
    await dialog.getByLabel("Channel name", { exact: true }).fill(name);
    await dialog.getByRole("checkbox", { name: "Public channel (listed in the catalog)" }).uncheck();
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.page.getByRole("heading", { name, exact: true })).toBeVisible();

    await conversationAction(owner.page, "Conversation settings");
    const members = owner.page.getByRole("region", { name: "Members", exact: true });
    await members.getByLabel("Invite people", { exact: true }).fill(guest.user.username);
    const [submission] = await Promise.all([
      owner.page.waitForResponse(r => r.url().includes("chat.addMembers") && r.request().method() === "POST"),
      members.getByRole("button", { name: `Invite people: ${guest.user.name}`, exact: true }).click(),
    ]);
    expect(submission.ok()).toBe(true);

    await openInbox(guest.page);
    const request = requests(guest.page).getByRole("listitem").filter({ hasText: name });
    await expect(request).toBeVisible();
    await expect(guest.page.getByRole("link", { name })).toHaveCount(0);
    await request.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(request).toHaveCount(0);
    await openInbox(guest.page);
    await expect(request).toHaveCount(0);
    await expect(guest.page.getByRole("link", { name })).toHaveCount(0);
    await owner.page.reload();
    await conversationAction(owner.page, "Conversation settings");
    await expect(members).toBeVisible();
    await expect(members.getByText(guest.user.name, { exact: true })).toHaveCount(0);
  } finally {
    await closeAccounts(...accounts);
  }
});
