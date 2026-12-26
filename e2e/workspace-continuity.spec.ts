import { expect, test, type Page } from "@playwright/test";

import { closeAccounts, newAccount, openDm, sendChat } from "./helpers";

/** Keep actual node references: rerendering visually identical UI cannot pass. */
async function captureNodes(page: Page, selectors: string[]) {
  return page.evaluateHandle((selectors) => selectors.map((s) => {
    const node = document.querySelector(s);
    if (!node) throw new Error(`Missing workspace element: ${s}`);
    return { s, node };
  }), selectors);
}

test("a real mini conversation and both rails survive workspace navigation, but not logout", async ({
  baseURL, browser, isMobile,
}, info) => {
  test.skip(isMobile, "On phones the same action opens the full conversation instead of a mini window.");
  if (!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname))
    throw new Error("Run only against the disposable local stack.");

  const alice = await newAccount(browser, "navowner");
  const bob = await newAccount(browser, "navfriend");
  try {
    const { page } = alice;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDm(bob.page, alice.user.username);
    await sendChat(bob.page, "See you in Explore!", "enter");

    const nav = page.locator("[data-workspace-navigation]");
    const rail = page.locator("[data-workspace-rail]");
    const mini = page.locator("[data-mini-chat]");
    const draft = mini.getByRole("textbox", { name: "Write a message…", exact: true });
    const text = "Keep this draft while I look around.";
    await expect(rail).toBeVisible();
    await rail.getByRole("combobox").fill("art");
    await expect(rail.getByRole("combobox")).toHaveValue("art");
    const shell = await captureNodes(page, ["[data-workspace-shell]", "[data-workspace-navigation]", "[data-workspace-rail]"]);
    let hardNavigations = 0;
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) hardNavigations++;
    });

    const visit = async (label: string, path: string, showRail: boolean) => {
      const link = nav.getByRole("link", { name: new RegExp(`^${label}(,|$)`) });
      await link.click();
      await expect(page).toHaveURL((url) => url.pathname.replace(/\/$/, "") === path);
      await expect(link).toHaveAttribute("aria-current", "page");
      if (showRail) await expect(rail).toBeVisible();
      else await expect(rail).toBeHidden();
    };

    await visit("Messages", "/messages", false);
    await page.getByRole("button", { name: `Conversation actions: ${bob.user.name}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Open in mini window", exact: true }).click();
    await expect(mini.getByText("See you in Explore!", { exact: true })).toBeVisible();
    await draft.fill(text);
    const chat = await captureNodes(page, ["[data-mini-chat]", "[data-mini-chat] textarea"]);
    const verify = async () => {
      expect(await shell.evaluate(nodes => nodes.every(({ s, node }) => node === document.querySelector(s)))).toBe(true);
      expect(await chat.evaluate(nodes => nodes.every(({ s, node }) => node === document.querySelector(s)))).toBe(true);
      await expect(draft).toHaveValue(text);
      await expect(rail.locator("input[type=search]")).toHaveValue("art");
      expect(hardNavigations).toBe(0);
    };
    await visit("Explore", "/explore", true);
    await verify();
    if (process.env.E2E_NAV_SCREENSHOT === "1") {
      await page.screenshot({ path: info.outputPath("explore-mini-chat.png"), animations: "disabled" });
    }
    await visit("Search", "/search", true);
    await verify();
    await nav.getByRole("button", { name: "More", exact: true }).click();
    const menu = page.getByRole("dialog", { name: "More destinations" });
    await menu.getByRole("searchbox").fill("Settings");
    await menu.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/?$/);
    await expect(rail).toBeHidden();
    await verify();
    await page.goBack();
    await expect(nav.getByRole("link", { name: "Search", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(rail).toBeVisible();
    await verify();
    await visit("Home", "/home", true);
    await verify();
    await visit("Messages", "/messages", false);
    await verify();
    if (process.env.E2E_NAV_SCREENSHOT === "1") {
      await page.screenshot({ path: info.outputPath("messages-mini-chat.png"), animations: "disabled" });
    }

    // Keep A's draft open, then change account in the SAME tab (no page.goto).
    await nav.getByRole("link", { name: "Profile", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await verify();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expect(mini).toHaveCount(0);
    await expect(nav).toHaveCount(0);
    await page.locator('a[href="/login"]:visible').first().click();
    await page.getByLabel("Email", { exact: true }).fill(bob.user.email);
    await page.getByLabel("Password", { exact: true }).fill(bob.user.password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    // B dismissed onboarding in a DIFFERENT browser. Its completion state
    // is per-account, per-browser; do not copy A's local preferences to B.
    const skip = page.getByRole("button", { name: "Skip for now", exact: true });
    await expect(skip).toBeVisible();
    await expect(mini).toHaveCount(0);
    await skip.click();
    await expect(page).toHaveURL(/\/home\/?$/);
    await expect(nav.getByRole("link", { name: `${bob.user.name} (@${bob.user.username})` })).toBeVisible();
    await expect(mini).toHaveCount(0);
    await expect(rail.getByRole("combobox")).toHaveValue("");
    await visit("Messages", "/messages", false);
    await page.getByRole("button", { name: `Conversation actions: ${alice.user.name}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Open in mini window", exact: true }).click();
    await expect(draft).toHaveValue("");
    await expect(mini.getByText(text, { exact: true })).toHaveCount(0);
    expect(hardNavigations).toBe(0);

    // Exercise the router's history listener, NOT page.goto(): only its
    // security guard can turn this same-document event into a real reload.
    const popTo = async (path: string) => {
      await page.evaluate((path) => {
        const current = history.state ?? {};
        history.pushState({ ...current, __TSR_index: (current.__TSR_index ?? 0) + 1 }, "", path);
        window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      }, path);
    };
    await draft.fill("Private draft before opening the encryption settings");
    const ordinaryDoc = await page.evaluate(() => performance.timeOrigin);
    await popTo("/secure-messages");
    await expect.poll(() => hardNavigations).toBe(1);
    await page.waitForLoadState("domcontentloaded");
    await expect(page).toHaveURL(/\/secure-messages$/);
    await expect(nav).toHaveCount(0);
    await expect(mini).toHaveCount(0);
    await expect(rail).toHaveCount(0);
    const secureDoc = await page.evaluate(() => performance.timeOrigin);
    expect(secureDoc).not.toBe(ordinaryDoc);
    await popTo("/messages");
    await expect.poll(() => hardNavigations).toBe(2);
    await expect(nav).toBeVisible();
    await expect(mini).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(secureDoc);
  } finally {
    await closeAccounts(alice, bob);
  }
});
