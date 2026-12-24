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
      const profile = guest.page.getByRole("region", { name: /'s profile$/ });
      await profile
        .getByRole("button", { name: `Follow ${fan.user.name}`, exact: true })
        .click();
      await expect(
        profile.getByRole("button", { name: `Unfollow ${fan.user.name}`, exact: true }),
      ).toBeVisible({ timeout: 15_000 });
    });

    await test.step("author switches to a private account", async () => {
      await author.page.goto("/settings?section=profile");
      const toggle = settingToggle(author.page, "Private account (follow requests)");
      await expect(toggle).toBeEnabled({ timeout: 15_000 });
      if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
      await expect(toggle).toBeChecked();
      await author.page.getByRole("button", { name: "Save profile images and extras" }).click();
      await expect(author.page.getByText("Profile extras saved")).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("fan requests to follow the private author", async () => {
      await gotoProfile(fan.page, author.user.username);
      const profile = fan.page.getByRole("region", { name: /'s profile$/ });
      await expect(profile.getByText("Private account")).toBeVisible();
      await profile
        .getByRole("button", { name: `Follow ${author.user.name}`, exact: true })
        .click();
      await expect(
        profile.getByRole("button", {
          name: `Cancel follow request to ${author.user.name}`,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15_000 });
    });

    await test.step("author accepts the follow request in settings", async () => {
      await author.page.goto("/settings?section=safety#settings-safety-requests");
      const requests = author.page.getByRole("region", { name: /Follow requests/ });
      await expect(requests.getByRole("heading", { name: /Follow requests/ })).toBeVisible({
        timeout: 15_000,
      });
      const row = requests.getByRole("listitem").filter({ hasText: fan.user.name });
      await expect(row).toHaveCount(1);
      const accept = row.getByRole("button", { name: `Accept: ${fan.user.name}`, exact: true });
      await expect(accept).toBeEnabled();
      await accept.click();
      await expect(author.page.getByText("Follow request accepted")).toBeVisible({
        timeout: 15_000,
      });
      await expect(row).toHaveCount(0);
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
      await postCard(fan.page, postText).getByRole("link", { name: `View post by ${author.user.name}`, exact: true }).click();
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
      await card.getByRole("button", { name: "Repost", exact: true }).click();
      await fan.page.getByRole("menuitem", { name: "Quote", exact: true }).click();
      await fan.page.getByPlaceholder("Add your comment").fill(quoteText);
      await card.getByRole("button", { name: "Post", exact: true }).click();
      await expect(fan.page.getByText("Post published", { exact: true })).toBeVisible();
      await gotoProfile(fan.page, fan.user.username);
      await expect(fan.page.getByText(quoteText, { exact: true })).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("each notification reaches the right recipient", async () => {
      await author.page.goto("/notifications");
      await expect(author.page.getByRole("heading", { name: "Notifications" })).toBeVisible();
      const fromFan = author.page.getByRole("listitem").filter({ hasText: fan.user.name });
      for (const verb of [
        "liked your post",
        "replied to your post",
        "quoted your post",
        "requested to follow you",
      ]) {
        await expect(fromFan.filter({ hasText: verb })).toBeVisible({ timeout: 20_000 });
      }

      // The public follow was guest → fan. The private author received a
      // request, and approving it notified the requester, not the author.
      await fan.page.goto("/notifications");
      const received = fan.page.getByRole("listitem");
      await expect(received.filter({ hasText: guest.user.name }).filter({ hasText: "started following you" })).toBeVisible();
      await expect(received.filter({ hasText: author.user.name }).filter({ hasText: "accepted your follow request" })).toBeVisible();
    });
  } finally {
    await closeAccounts(author, fan, guest);
  }
});
