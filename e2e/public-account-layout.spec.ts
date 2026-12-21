import { expect, test } from "@playwright/test";

test("Public account forms preserve readable fields and reachable recovery actions", async ({ page }) => {
  await page.goto("/register");
  const passwordFields = ["password", "confirmPassword"] as const;
  await expect(page.locator('input[name="password"]')).toBeVisible();

  for (const width of [320, 768, 896, 1440]) {
    await test.step(`Registration fields fit at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 840 });
      for (const name of passwordFields) {
        const field = page.locator(`input[name="${name}"]`);
        await expect(field).toBeVisible();
        const writableWidth = await field.evaluate((input) => {
          const style = getComputedStyle(input);
          // Some engines report the inner editor as a password input's
          // clientWidth. Start from the border box to subtract the icon,
          // reveal action and borders exactly once across engines.
          return input.getBoundingClientRect().width
            - parseFloat(style.borderInlineStartWidth) - parseFloat(style.borderInlineEndWidth)
            - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
        });
        expect(writableWidth, `${name} editable width at ${width}px`).toBeGreaterThanOrEqual(150);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    });
  }

  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/login");
  const forgot = page.locator('a[href="/forgot-password"]');
  await expect(forgot).toBeVisible();
  expect(await forgot.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.9);
  await forgot.click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("button", { name: "Send reset link", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email", exact: true })).toBeVisible();
  const back = page.locator('a[href="/login"]');
  await expect(back).toBeVisible();
  expect(await back.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.9);
  await back.click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/reset-password");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator('a[href="/forgot-password"]').click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("button", { name: "Send reset link", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email", exact: true })).toBeVisible();
});

test("Retired Neon signup links open the normal registration form", async ({ page }) => {
  await page.goto("/neon-signup?callbackURL=https%3A%2F%2Fexample.test");
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.locator('input[name="confirmPassword"]')).toBeVisible();
  await expect(page.locator('a[href="/login"]')).toBeVisible();
});
