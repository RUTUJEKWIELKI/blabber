import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  gotoProfile,
  newContext,
  obtainInviteCode,
  publishPost,
  register,
  uniqueText,
  uniqueUser,
  waitForMailLink,
} from "./helpers";

/**
 * A — closed-beta entry: invite registration, email verification via
 * Mailpit, onboarding, profile, first post.
 * Needs: E2E_INVITE_CODE (with a use left) or E2E_ADMIN_EMAIL/PASSWORD
 * (+ ADMIN_EMAILS on the server) to mint a code; MAILPIT_URL + server
 * SMTP pointed at Mailpit for the verification mail.
 */
test("A: invite registration, email verification, onboarding, first post", async ({ browser }) => {
  const inviteCode = await obtainInviteCode(browser);
  const context = await newContext(browser);
  const page = await context.newPage();
  const user = uniqueUser("invited");
  try {
    await test.step("register with the invite code", async () => {
      // Skip the first-run prompt to verify email first. The full onboarding
      // flow is exercised explicitly below, after following the verification link.
      await register(page, user, { inviteCode });
      await expect(page).toHaveURL(/\/home/);
    });

    await test.step("verify email through the Mailpit link", async () => {
      await page.goto("/settings?section=account");
      const account = page.getByRole("region", { name: "Account security" });
      await expect(account.getByText("Not verified")).toBeVisible({ timeout: 15_000 });
      await account.getByRole("button", { name: "Resend verification email" }).click();
      await expect(page.getByText("Verification email sent")).toBeVisible({ timeout: 15_000 });

      const link = await waitForMailLink(user.email, /verify/i);
      await page.goto(link);
      await page.goto("/settings?section=account");
      await expect(
        page.getByRole("region", { name: "Account security" }).getByText("Verified", { exact: true }),
      ).toBeVisible({ timeout: 15_000 });
    });

    await test.step("walk onboarding (interests, profile, people, preferences)", async () => {
      await page.goto("/onboarding");
      await expect(page.getByRole("heading", { name: "Make incommon yours" })).toBeVisible();
      await expect(page.getByText("What are you into?")).toBeVisible();
      const interests = page.getByRole("group", { name: "Your interests" });
      const firstInterest = interests.getByRole("button").first();
      if (await firstInterest.isVisible().catch(() => false)) await firstInterest.click();
      await page.getByRole("button", { name: "Continue", exact: true }).click();

      await expect(page.getByText("Your profile", { exact: true })).toBeVisible();
      const bio = uniqueText("E2E bio");
      await page.getByLabel("Bio", { exact: true }).fill(bio);
      await page.getByRole("button", { name: "Continue", exact: true }).click();

      await expect(page.getByText("People to follow")).toBeVisible();
      await page.getByRole("button", { name: "Continue", exact: true }).click();

      await expect(page.getByText("Language and look")).toBeVisible();
      await page.getByRole("button", { name: "Start reading" }).click();
      await expect(page).toHaveURL(/\/home/, { timeout: 15_000 });
      await expect(page.getByText("Welcome in. Your choices are saved.")).toBeVisible();
    });

    await test.step("profile shows the onboarding bio", async () => {
      await gotoProfile(page, user.username);
      await expect(page.getByText(/E2E bio/)).toBeVisible();
    });

    await test.step("publish the first post and see it on the profile", async () => {
      const text = uniqueText("A first post");
      await publishPost(page, text);
      await gotoProfile(page, user.username);
      await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 15_000 });
    });
  } finally {
    await closeAccounts({ context, page, user });
  }
});
