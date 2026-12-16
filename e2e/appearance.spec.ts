import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("Appearance: deep link, saved preferences and narrow to wide layouts", async ({ page }) => {
  await register(page, uniqueUser("look"));
  // Registration can briefly show /home before the first-run redirect.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/settings?section=appearance");

  const tab = page.getByRole("tab", { name: "Appearance", exact: true });
  const panel = page.getByRole("tabpanel", { name: "Appearance", exact: true });
  const compact = panel.getByRole("radio", { name: "Compact", exact: true });
  const high = panel.getByRole("radio", { name: "High", exact: true });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(panel).toBeVisible();
  await compact.check();
  await panel.getByRole("radio", { name: "Normal", exact: true }).press("ArrowRight");
  await expect(high).toBeChecked();

  await page.reload();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(compact).toBeChecked();
  await expect(high).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");

  // A scrollable desktop panel can overflow even when the document fits.
  for (const width of [320, 1440]) {
    await test.step(`Appearance fits at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 800 });
      await expect(panel).toBeVisible();
      await panel.evaluate(() => document.fonts.ready.then(() => undefined));
      const overflow = await panel.evaluate((element) =>
        [document.documentElement, element].map((node) => node.scrollWidth - node.clientWidth),
      );
      expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
    });
  }
});
