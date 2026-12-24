import { expect, test } from "@playwright/test";

const publicPaths = ["/terms", "/privacy", "/community-guidelines", "/cookies", "/compare", "/changelog"] as const;

test("public trust pages are reachable, refreshable and readable on phone and desktop", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("incommon:language", "en"));
  await page.goto("/");
  const footer = page.locator("footer").last();
  for (const path of publicPaths) {
    await expect(footer.locator(`a[href="${path}"]`).first()).toBeVisible();
  }
  for (const width of [320, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of publicPaths) {
      await test.step(`${path} at ${width}px`, async () => {
        const response = await page.goto(path);
        expect(response?.ok()).toBe(true);
        await expect.poll(() => {
          const pathname = new URL(page.url()).pathname;
          return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
        }).toBe(path);
        const main = page.getByRole("main");
        await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        if (["/terms", "/privacy", "/community-guidelines"].includes(path)) {
          await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
        }
      });
    }
  }
});
