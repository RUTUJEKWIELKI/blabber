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

test("policy reader opens the actual localized draft and retains stable anchors after a document-only language switch", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("incommon:language", "ja"));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/privacy");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "ja");
  const disclosure = main.locator('details:has(nav a[href^="#"])');
  await expect(disclosure).not.toHaveAttribute("open", "");
  await disclosure.locator("summary").click();
  const firstTarget = await disclosure.locator("a").first().getAttribute("href");
  expect(firstTarget).toMatch(/^#[a-z]/);
  await main.getByRole("combobox").click();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(26);
  await page.getByRole("option", { name: "繁體中文" }).click();
  await expect(main.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "zh-Hant");
  await expect(disclosure.locator("a").first()).toHaveAttribute("href", firstTarget!);
  await disclosure.locator("a").first().click();
  await expect.poll(() => new URL(page.url()).hash).toBe(firstTarget);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("incommon:language"))).toBe("ja");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
