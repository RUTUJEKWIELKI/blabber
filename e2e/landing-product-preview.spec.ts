import { expect, test } from "@playwright/test";

import { preparePage } from "./helpers";

test("Landing: product preview, language and account entry fit a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await preparePage(page);
  await page.goto("/");

  const main = page.getByRole("main");
  const demo = main.locator("#podglad");
  await expect(main.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(main.getByRole("link", { name: "Create account", exact: true }).first())
    .toHaveAttribute("href", /^\/register(?:[?#]|$)/);
  await expect(main.getByRole("link", { name: "Sign in", exact: true }).first())
    .toHaveAttribute("href", /^\/login(?:[?#]|$)/);
  await expect(demo.getByRole("tabpanel")).toHaveCount(1);
  // The docs mount is served by Fumadocs, not the client-side app router.
  for (const href of ["/docs", "/docs/self-hosting", "/docs/apps-and-games"]) {
    await expect(main.locator(`a[href="${href}"]`).first()).toBeVisible();
  }

  await page.getByRole("button", { name: /^Language:/ }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds, "the language menu is on screen").not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(-1);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(321);
  expect(bounds!.y).toBeGreaterThanOrEqual(-1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(668);
  await menu.getByRole("searchbox").fill("polski");
  await menu.getByRole("menuitemradio", { name: "Polski", exact: true }).click();
  await expect(main).toHaveAttribute("lang", "pl");

  const messages = demo.getByRole("tab", { name: "Wiadomości", exact: true });
  const profile = demo.getByRole("tab", { name: "Profil", exact: true });
  await messages.click();
  await expect(messages).toHaveAttribute("aria-selected", "true");
  await messages.press("ArrowRight");
  await expect(profile).toBeFocused();
  await expect(profile).toHaveAttribute("aria-selected", "true");
  await expect(demo.getByRole("tabpanel")).toHaveCount(1);

  // Resize the same active preview, rather than only testing the default pane.
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )).toBeLessThanOrEqual(1);
    await expect(profile).toHaveAttribute("aria-selected", "true");
    const gaps = await demo.evaluate(frame => {
      const active = frame.querySelector('[role="tabpanel"][aria-hidden="false"]');
      const tabs = frame.querySelector('[role="tablist"]');
      if (!active || !tabs) return null;
      const panel = active.getBoundingClientRect();
      return {
        above: panel.top - tabs.getBoundingClientRect().bottom,
        below: frame.getBoundingClientRect().bottom - panel.bottom,
      };
    });
    expect(gaps, "the current tab has a measurable panel").not.toBeNull();
    expect(gaps!.above, "hidden panels do not create empty rows above the active panel").toBeLessThan(20);
    expect(gaps!.below, "the active panel does not leave an empty preview frame").toBeLessThan(56);
  }
});

test("Landing: feature stories remain readable and games lead to the guide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await preparePage(page, "pl");
  await page.goto("/#funkcje");

  const showcase = page.locator("#funkcje");
  await expect(showcase.getByRole("heading", { name: "Skąd ten plan na niedzielę?" })).toBeVisible();
  for (const title of ["Znajdź zaproszenie", "Pożycz cienkopis", "Wpadnij następnym razem", "Przerwa między rozmowami"]) {
    await expect(showcase.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
  const gameGuide = showcase.getByRole("link");
  await expect(gameGuide).toHaveAttribute("href", "/docs/apps-and-games");

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await showcase.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return Array.from(element.querySelectorAll("h3, img, a, .story-games > li")).every((child) => {
        const bounds = child.getBoundingClientRect();
        return bounds.left >= left - 1 && bounds.right <= right + 1;
      });
    })).toBe(true);
    await expect(gameGuide).toBeVisible();
  }
});
