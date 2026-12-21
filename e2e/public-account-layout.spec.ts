import { expect, test } from "@playwright/test";

test("Public account forms preserve readable fields and reachable recovery actions", async ({ page }) => {
  await page.goto("/register");
  const password = page.locator('input[name="password"]');
  await expect(password).toBeVisible();

  for (const width of [320, 768, 896, 1440]) {
    await test.step(`Registration fields fit at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 840 });
      const writableWidth = await password.evaluate((input) => {
        const style = getComputedStyle(input);
        return input.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      });
      // Measure the usable text area, excluding the decorative icon and reveal action.
      expect(writableWidth).toBeGreaterThanOrEqual(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    });
  }

  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/login");
  const forgot = page.locator('a[href="/forgot-password"]');
  await expect(forgot).toBeVisible();
  expect(await forgot.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.9);
  await forgot.click();
  await expect(page.getByRole("textbox")).toBeVisible();
  const back = page.locator('a[href="/login"]');
  await expect(back).toBeVisible();
  expect(await back.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.9);
  await back.click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/reset-password");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator('a[href="/forgot-password"]').click();
  await expect(page.getByRole("textbox")).toBeVisible();
});
