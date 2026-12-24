import { expect, test } from "@playwright/test";

import { preferenceScript, register, uniqueText } from "./helpers";

test("the composer and archive never claim unattributed drafts on a shared browser", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const old = uniqueText("Unattributed writing");
  const mine = uniqueText("My working copy");
  await page.evaluate((text) => {
    localStorage.setItem("incommon:draft:post", text);
    localStorage.setItem("incommon:draft:reply:earlier", text);
  }, old);
  await page.reload();
  const field = page.getByRole("textbox", { name: "Write a post", exact: true });
  await expect(field).toHaveValue("");
  await field.fill(mine);
  await expect.poll(() => page.evaluate((text) => Object.keys(localStorage).some(
    key => key.startsWith("incommon:draft:v2:") && localStorage.getItem(key)?.includes(text),
  ), mine)).toBe(true);
  await page.goto("/drafts");
  await expect(page.getByRole("main").getByText(mine, { exact: true })).toBeVisible();
  await expect(page.getByText(old, { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("incommon:draft:post"))).toBe(old);
});

test("mobile reading routes render the selected language and theme without horizontal page scroll", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A single mobile matrix covers phone and tablet viewports.");
  await register(page);
  const cases = [
    { width: 320, language: "de", theme: "dark", headings: ["Benachrichtigungen", "Entdecken", "Suche", "Lesezeichen", "Entwürfe"] },
    { width: 390, language: "pl", theme: "light", headings: ["Powiadomienia", "Odkrywaj", "Szukaj", "Zapisane", "Szkice"] },
    { width: 768, language: "en", theme: "dark", headings: ["Notifications", "Explore", "Search", "Bookmarks", "Drafts"] },
  ];
  for (const { width, language, theme, headings } of cases) {
    await test.step(`${width}px, ${language}, ${theme}`, async () => {
      const view = await page.context().newPage();
      try {
        await view.setViewportSize({ width, height: 820 });
        await view.addInitScript(preferenceScript(), { language, theme });
        const errors: string[] = [];
        view.on("pageerror", e => errors.push(e.name));
        for (const [index, path] of ["/notifications", "/explore", "/search", "/bookmarks", "/drafts"].entries()) {
          await view.goto(path);
          await expect(view.getByRole("main").getByRole("heading", { name: headings[index], exact: true, level: 1 })).toBeVisible();
          await expect(view.locator("html")).toHaveAttribute("lang", language);
          expect(await view.locator("html").evaluate(el => el.classList.contains("dark"))).toBe(theme === "dark");
          expect(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        }
        expect(errors).toEqual([]);
      } finally { await view.close(); }
    });
  }
});
