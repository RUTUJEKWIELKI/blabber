import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, test, type BrowserContext } from "@playwright/test";

import { preferenceScript, register, uniqueUser } from "./helpers";

/**
 * Visual audit: key pages at 5 viewports × light/dark × pl/en/de
 * (German = long-word stress). Screenshots land in
 * test-results/visual/<lang>-<theme>/<page>-<w>x<h>.png and every page
 * asserts no horizontal scroll (scrollWidth <= clientWidth + 1).
 *
 * Chromium project only — the matrix already covers the viewports;
 * running it in every project would quadruple identical screenshots.
 * One account is registered once and reused via storageState.
 */

const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
] as const;

const LANGUAGES = ["pl", "en", "de"] as const;
const THEMES = ["light", "dark"] as const;

const PAGES = [
  { slug: "landing", path: "/", auth: false },
  { slug: "login", path: "/login", auth: false },
  { slug: "register", path: "/register", auth: false },
  { slug: "home", path: "/home", auth: true },
  { slug: "explore", path: "/explore", auth: true },
  { slug: "notifications", path: "/notifications", auth: true },
  { slug: "messages", path: "/messages", auth: true },
  { slug: "profile", path: "/profile", auth: true },
  { slug: "settings", path: "/settings", auth: true },
] as const;

const OUT_DIR = path.join("test-results", "visual");
// Never persist authenticated cookies in the screenshot artifact directory.
let authState: Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("visual audit", () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    test.skip(
      testInfo.project.name !== "chromium",
      "visual matrix runs once (chromium); viewports cover mobile/tablet/desktop",
    );
    await mkdir(OUT_DIR, { recursive: true });
    const context = await browser.newContext({ locale: "en-US" });
    await context.addInitScript(preferenceScript(), { language: "en", theme: "light" });
    const page = await context.newPage();
    await register(page, uniqueUser("visual"));
    authState = await context.storageState();
    await context.close();
  });

  for (const language of LANGUAGES) {
    for (const theme of THEMES) {
      for (const viewport of VIEWPORTS) {
        test(`visual ${language}/${theme} ${viewport.width}x${viewport.height}`, async ({
          browser,
        }, testInfo) => {
          test.skip(
            testInfo.project.name !== "chromium",
            "visual matrix runs once (chromium); viewports cover mobile/tablet/desktop",
          );
          const dir = path.join(OUT_DIR, `${language}-${theme}`);
          await mkdir(dir, { recursive: true });

          const locale = language === "pl" ? "pl-PL" : language === "de" ? "de-DE" : "en-US";
          const makeContext = async (auth: boolean): Promise<BrowserContext> => {
            const ctx = await browser.newContext({
              viewport,
              locale,
              colorScheme: theme,
              ...(auth ? { storageState: authState } : {}),
            });
            // App-level preferences win over storageState: language via
            // incommon:language, theme via next-themes' vite-ui-theme.
            await ctx.addInitScript(preferenceScript(), { language, theme });
            return ctx;
          };
          // Public pages in an anonymous context (login/register would
          // otherwise render signed-in), app pages with the saved session.
          const anonContext = await makeContext(false);
          const authContext = await makeContext(true);
          const anonPage = await anonContext.newPage();
          const authPage = await authContext.newPage();
          try {
            for (const target of PAGES) {
              const page = target.auth ? authPage : anonPage;
              await test.step(`${target.slug} (${target.path})`, async () => {
                await page.goto(target.path);
                await page.waitForLoadState("networkidle").catch(() => undefined);
                // Let lazy dictionaries (de) and fonts settle.
                await page.waitForTimeout(400);
                const overflow = await page.evaluate(() => {
                  const el = document.documentElement;
                  return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
                });
                expect(
                  overflow.scrollWidth,
                  `${target.path} ${language}/${theme} ${viewport.width}x${viewport.height}: horizontal scroll`,
                ).toBeLessThanOrEqual(overflow.clientWidth + 1);
                await page.screenshot({
                  path: path.join(
                    dir,
                    `${target.slug}-${viewport.width}x${viewport.height}.png`,
                  ),
                  fullPage: false,
                });
              });
            }
          } finally {
            await anonContext.close();
            await authContext.close();
          }
        });
      }
    }
  }
});
