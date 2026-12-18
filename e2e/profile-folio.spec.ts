import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("Profile: identity, actions and readable section tabs fit narrow and wide layouts", async ({ page }) => {
  const account = uniqueUser("folio");
  await register(page, account);
  await page.goto("/profile");
  const profile = page.getByRole("region", { name: `${account.name}'s profile` });
  const title = profile.getByRole("heading", { name: account.name, exact: true });
  const tabs = page.getByRole("tablist", { name: "Profile content" });
  await expect(title).toBeVisible();
  await expect(profile.getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/settings?section=profile");
  await expect(tabs.getByRole("tab")).toHaveCount(5);

  for (const width of [320, 768, 1440]) {
    await test.step(`The profile and all five tab labels fit at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await profile.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const scope of [profile, tabs]) {
        expect(await scope.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      for (const tab of await tabs.getByRole("tab").all()) {
        const label = tab.locator("span").last();
        const rect = await label.boundingBox();
        expect(rect?.width ?? 0).toBeGreaterThan(1);
      }
    });
  }

  await page.setViewportSize({ width: 320, height: 900 });
  await tabs.getByRole("tab", { name: "Bookmarks" }).click();
  await expect(tabs.getByRole("tab", { name: "Bookmarks" })).toHaveAttribute("aria-selected", "true");
  await profile.getByRole("button", { name: "View as someone else" }).click();
  await expect(tabs.getByRole("tab", { name: "Bookmarks" })).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Posts", exact: true })).toHaveAttribute("aria-selected", "true");
});
