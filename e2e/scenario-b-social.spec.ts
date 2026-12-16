import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  gotoProfile,
  newAccount,
  postCard,
  publishPost,
  settingToggle,
  uniqueText,
} from "./helpers";

/**
 * B — social graph with three independent accounts: public follow,
 * private account + follow-request acceptance, like, reply, quote and
 * the resulting notifications.
 */
test("B: follow, private account, like, reply, quote, notifications", async ({ browser }) => {
  const author = await newAccount(browser, "author");
  const fan = await newAccount(browser, "fan");
  const guest = await newAccount(browser, "guest");
  try {
    await test.step("guest follows the public fan account instantly", async () => {
      await gotoProfile(guest.page, fan.user.username);
      await guest.page
        .getByRole("button", { name: `Follow ${fan.user.name}`, exact: true })
        .click();
      await expect(
        guest.page.getByRole("button", { name: `Unfollow ${fan.user.name}`, exact: true }),
      ).toBeVisible({ timeout: 15_000 });
    });

    await test.step("author switches to a private account", async () => {
      await author.page.goto("/settings");
      const toggle = settingToggle(author.page, "Private account (follow requests)");
      await expect(toggle).toBeEnabled({ timeout: 15_000 });
      if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
      await expect(toggle).toBeChecked();
      await author.page.getByRole("button", { name: "Save profile extras" }).click();
      await expect(author.page.getByText("Profile extras saved")).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("fan requests to follow the private author", async () => {
      await gotoProfile(fan.page, author.user.username);
      await expect(fan.page.getByText("Private account")).toBeVisible();
      await fan.page
        .getByRole("button", { name: `Follow ${author.user.name}`, exact: true })
        .click();
      await expect(
        fan.page.getByRole("button", {
          name: `Cancel follow request to ${author.user.name}`,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15_000 });
    });

    await test.step("author accepts the follow request in settings", async () => {
      await author.page.goto("/settings?section=safety");
      await expect(author.page.getByRole("heading", { name: "Follow requests" })).toBeVisible({
        timeout: 15_000,
      });
      const row = author.page.locator("li").filter({ hasText: fan.user.name }).first();
      await row.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(author.page.getByText("Follow request accepted")).toBeVisible({
        timeout: 15_000,
      });
    });

    const postText = uniqueText("B author post");
    await test.step("author publishes; fan now sees and likes it", async () => {
      await publishPost(author.page, postText);
      await gotoProfile(fan.page, author.user.username);
      const card = postCard(fan.page, postText);
      await expect(card).toBeVisible({ timeout: 15_000 });
      await card
        .getByRole("button", { name: `Like post by ${author.user.name}`, exact: true })
        .click();
      await expect(
        card.getByRole("button", { name: `Unlike post by ${author.user.name}`, exact: true }),
      ).toBeVisible({ timeout: 15_000 });
    });

    const replyText = uniqueText("B reply");
    await test.step("fan replies on the post page", async () => {
      await postCard(fan.page, postText).getByRole("link", { name: "Open post" }).click();
      await expect(fan.page).toHaveURL(/\/posts\//, { timeout: 15_000 });
      await fan.page.getByPlaceholder(`Reply to ${author.user.name}`).fill(replyText);
      await fan.page.getByRole("button", { name: "Reply", exact: true }).click();
      await expect(fan.page.getByText(replyText, { exact: true })).toBeVisible({
        timeout: 15_000,
      });
    });

    const quoteText = uniqueText("B quote");
    await test.step("fan quotes the post", async () => {
      await gotoProfile(fan.page, author.user.username);
      const card = postCard(fan.page, postText);
      await card.getByRole("button", { name: "Quote post", exact: true }).click();
      await fan.page.getByPlaceholder("Add your comment").fill(quoteText);
      await fan.page.getByRole("button", { name: "Post", exact: true }).click();
      await gotoProfile(fan.page, fan.user.username);
      await expect(fan.page.getByText(quoteText, { exact: true })).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("author sees like/reply/quote/follow notifications", async () => {
      await author.page.goto("/notifications");
      await expect(author.page.getByRole("heading", { name: "Notifications" })).toBeVisible();
      for (const verb of [
        "liked your post",
        "replied to your post",
        "quoted your post",
        "started following you",
      ]) {
        await expect(author.page.getByText(verb).first()).toBeVisible({ timeout: 20_000 });
      }
    });
  } finally {
    await closeAccounts(author, fan, guest);
  }
});
