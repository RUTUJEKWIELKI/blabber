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

test("Landing: keyboard-selected themes affect only the product preview", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await preparePage(page);
  await page.goto("/#podglad");

  const demo = page.locator("#podglad");
  const theme = page.getByRole("radiogroup", { name: "Preview: Toggle theme" });
  const dark = theme.getByRole("radio", { name: "Dark", exact: true });
  const light = theme.getByRole("radio", { name: "Light", exact: true });
  const system = theme.getByRole("radio", { name: "System", exact: true });
  const selectedTheme = page.locator(".product-preview");
  const readPreviewBackground = () => demo.evaluate(el => getComputedStyle(el).backgroundColor);
  const readGlobalTheme = () => page.evaluate(() => ({
    dark: document.documentElement.classList.contains("dark"),
    stored: localStorage.getItem("vite-ui-theme"),
  }));

  await expect(demo.getByRole("tabpanel")).toHaveCount(1);
  await expect(dark).toBeChecked();
  await expect(selectedTheme).toHaveAttribute("data-preview-theme", "dark");
  const darkBackground = await readPreviewBackground();
  const readPostContrast = () => demo.getByRole("tabpanel").locator("article").evaluate(article => {
    const body = article.querySelector(":scope > p");
    const panel = article.closest('[role="tabpanel"]');
    if (!body || !panel) return 0;
    function luminance(color: string) {
      const channels = color.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number) ?? [];
      return channels.reduce((sum, channel, index) => {
        const value = channel / 255;
        const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
      }, 0);
    }
    const ink = luminance(getComputedStyle(body).color);
    const paper = luminance(getComputedStyle(panel).backgroundColor);
    return (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
  });
  await expect.poll(readPostContrast).toBeGreaterThanOrEqual(4.5);
  await expect.poll(readGlobalTheme).toEqual({ dark: false, stored: "light" });

  await dark.focus();
  await page.keyboard.press("ArrowRight");
  await expect(light).toBeFocused();
  await expect(light).toBeChecked();
  await expect(selectedTheme).toHaveAttribute("data-preview-theme", "light");
  await expect.poll(readPreviewBackground).not.toBe(darkBackground);
  await expect.poll(readPostContrast).toBeGreaterThanOrEqual(4.5);
  await expect.poll(readGlobalTheme).toEqual({ dark: false, stored: "light" });

  await page.keyboard.press("ArrowRight");
  await expect(system).toBeFocused();
  await expect(system).toBeChecked();
  await expect(selectedTheme).toHaveAttribute("data-preview-theme", "system");
  await expect.poll(readPreviewBackground).toBe(darkBackground);
  await expect.poll(readGlobalTheme).toEqual({ dark: false, stored: "light" });
  await expect(page).toHaveURL(/#podglad$/);

  const fits = await theme.locator("label").evaluateAll(labels => {
    const boxes = labels.map(label => label.getBoundingClientRect());
    return boxes.length === 3 && boxes.every(({ left, right, top, bottom, width, height }, index) =>
      width > 0 && height >= 43.5 && left >= -1 && right <= window.innerWidth + 1 &&
      boxes.slice(index + 1).every(box => right <= box.left + 1 || box.right <= left + 1 ||
        bottom <= box.top + 1 || box.bottom <= top + 1),
    );
  });
  expect(fits, "preview theme options fit without overlap at 320px").toBe(true);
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

test("Landing: the product preview starts on the first mobile and desktop screen", async ({ page }) => {
  await preparePage(page);
  for (const [width, height] of [[320, 667], [390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const preview = page.locator("#podglad");
    await expect(preview.getByRole("tablist")).toBeVisible();
    await expect.poll(() => preview.evaluate(element => ({
      hasRoom: element.getBoundingClientRect().top + 112 < window.innerHeight,
      fits: document.documentElement.scrollWidth <= window.innerWidth + 1,
    }))).toEqual({ hasRoom: true, fits: true });
  }
});

test("Landing: the header theme follows its saved preference without changing the app preview", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("incommon:language", "en");
    if (localStorage.getItem("vite-ui-theme") === null) {
      localStorage.setItem("vite-ui-theme", "light");
    }
  });
  await page.goto("/");

  const landing = page.locator(".product-landing");
  const theme = page.getByRole("button", { name: "Toggle theme", exact: true });
  const preview = page.locator(".product-preview");
  const readBackground = () => landing.evaluate(element => getComputedStyle(element).backgroundColor);
  const chooseTheme = async (label: string) => {
    await theme.focus();
    await theme.press("Enter");
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    await expect(theme).toBeFocused();
  };

  await expect(theme).toBeVisible();
  await expect(landing).toHaveAttribute("data-landing-theme", "light");
  await expect(landing).toHaveCSS("color-scheme", "light");
  const lightBackground = await readBackground();
  await expect(preview).toHaveAttribute("data-preview-theme", "dark");

  await chooseTheme("Dark");
  await expect(landing).toHaveAttribute("data-landing-theme", "dark");
  await expect(landing).toHaveCSS("color-scheme", "dark");
  const darkBackground = await readBackground();
  expect(darkBackground).not.toBe(lightBackground);
  await expect(preview).toHaveAttribute("data-preview-theme", "dark");

  await page.reload();
  await expect(landing).toHaveAttribute("data-landing-theme", "dark");
  await chooseTheme("System");
  await expect(landing).toHaveAttribute("data-landing-theme", "system");
  await expect.poll(readBackground).toBe(darkBackground);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(readBackground).toBe(lightBackground);

  const previewTheme = page.getByRole("radiogroup", { name: "Preview: Toggle theme" });
  await previewTheme.getByRole("radio", { name: "Dark", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(preview).toHaveAttribute("data-preview-theme", "light");
  await expect(landing).toHaveAttribute("data-landing-theme", "system");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("vite-ui-theme"))).toBe("system");
});
