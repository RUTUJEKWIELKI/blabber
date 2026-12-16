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

  // The bio editor and visually hidden labels used to leak beyond the
  // profile panel, creating two nested scrollbars and a blank tail.
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  const domain = page.getByRole("textbox", { name: "Your domain" });
  await expect(domain).toBeEnabled();
  for (const [width, height] of [[1920, 1080], [1280, 640], [390, 844]] as const) {
    await test.step(`Profile has one vertical scroller at ${width}×${height}`, async () => {
      await page.setViewportSize({ width, height });
      await domain.focus();
      await expect.poll(() => domain.evaluate((field) => {
        let scrollers = 0;
        for (let node = field.parentElement; node; node = node.parentElement) {
          const scrollable = node === document.scrollingElement ||
            ["auto", "scroll"].includes(getComputedStyle(node).overflowY);
          if (scrollable && node.scrollHeight > node.clientHeight + 1) scrollers++;
        }
        const { x, y, width, height } = field.getBoundingClientRect();
        return { scrollers, unobscured: document.elementFromPoint(x + width / 2, y + height / 2) === field };
      })).toEqual({ scrollers: 1, unobscured: true });
      // Re-focus a tab before resizing so the next focus scrolls anew.
      await page.getByRole("tab", { name: "Profile", exact: true }).focus();
    });
  }
});
