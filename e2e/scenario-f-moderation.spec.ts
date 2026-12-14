import { expect, test } from "@playwright/test";

import {
  adminAccount,
  closeAccounts,
  confirmAdminAction,
  gotoProfile,
  newAccount,
  postCard,
  publishPost,
  uniqueText,
} from "./helpers";

/**
 * F — moderation loop with three accounts: report -> admin upholds with
 * hide_post enforcement -> post hidden everywhere -> author appeals
 * (post removal) -> admin accepts the appeal and unhides the post ->
 * post visible again.
 *
 * Note (verified in packages/api/src/routers/admin.ts): accepting an
 * appeal only lifts a suspension; it does NOT unhide a post. Restoring
 * is the separate Posts-tab Unhide action, exercised here explicitly.
 * Needs the admin seed env (E2E_ADMIN_EMAIL/PASSWORD + ADMIN_EMAILS).
 */
test("F: report, admin hide, appeal, restore", async ({ browser }) => {
  const author = await newAccount(browser, "reported");
  const reporter = await newAccount(browser, "reporter");
  const admin = await adminAccount(browser);
  const postText = uniqueText("F reported post");
  const details = uniqueText("F report details");
  try {
    await publishPost(author.page, postText);

    await test.step("reporter reports the post", async () => {
      await gotoProfile(reporter.page, author.user.username);
      const card = postCard(reporter.page, postText);
      await card.getByRole("button", { name: "Report post" }).click();
      const dialog = reporter.page.getByRole("dialog", { name: "Report post" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Reason").selectOption("Spam");
      await dialog.getByLabel("Details (optional)").fill(details);
      await dialog.getByRole("button", { name: "Send report" }).click();
      await expect(reporter.page.getByText("Report sent. Thank you.")).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("admin upholds the report with hide-post enforcement", async () => {
      await admin.page.goto("/admin");
      await expect(admin.page.getByRole("heading", { name: "Admin panel" })).toBeVisible({
        timeout: 15_000,
      });
      await admin.page.getByRole("button", { name: "Reports", exact: true }).click();
      const row = admin.page.locator("tr").filter({ hasText: details }).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row.getByText(postText)).toBeVisible();
      await row.getByLabel("Enforcement").selectOption("hide_post");
      await confirmAdminAction(row, "Uphold");
      await expect(row).toHaveCount(0, { timeout: 15_000 });
    });

    await test.step("the post is hidden from the reporter and the author profile", async () => {
      await gotoProfile(reporter.page, author.user.username);
      await expect(reporter.page.getByText(postText, { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      });
      await gotoProfile(author.page, author.user.username);
      await expect(author.page.getByText(postText, { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      });
    });

    const subject = uniqueText("F appeal");
    await test.step("author files a post-removal appeal", async () => {
      await author.page.goto("/admin");
      await author.page.getByLabel("Kind").selectOption("post_removal");
      await author.page.getByLabel("Appeal subject").fill(subject);
      await author.page
        .getByLabel("Your explanation")
        .fill("This post was a test fixture and breaks no rule; please restore it.");
      await author.page.getByRole("button", { name: "File appeal" }).click();
      await expect(author.page.getByText("Appeal filed")).toBeVisible({ timeout: 15_000 });
      await expect(author.page.getByText(subject)).toBeVisible({ timeout: 15_000 });
    });

    await test.step("admin accepts the appeal", async () => {
      await admin.page.goto("/admin");
      await admin.page.getByRole("button", { name: "Appeals", exact: true }).click();
      const row = admin.page.locator("tr").filter({ hasText: subject }).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await confirmAdminAction(row, "Accept");
      await expect(row).toHaveCount(0, { timeout: 15_000 });
    });

    await test.step("admin unhides the post in the Posts tab", async () => {
      await admin.page.getByRole("button", { name: "Posts", exact: true }).click();
      await admin.page.getByPlaceholder("Search post content").fill(postText);
      const row = admin.page.locator("tr").filter({ hasText: postText }).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row.getByText(/^hidden/)).toBeVisible();
      await confirmAdminAction(row, "Unhide");
      await expect(row.getByText(/^hidden/)).toHaveCount(0, {
        timeout: 15_000,
      });
    });

    await test.step("the post is visible again", async () => {
      await gotoProfile(reporter.page, author.user.username);
      await expect(reporter.page.getByText(postText, { exact: true })).toBeVisible({
        timeout: 15_000,
      });
    });
  } finally {
    await closeAccounts(author, reporter, admin);
  }
});
