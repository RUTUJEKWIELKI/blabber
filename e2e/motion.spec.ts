import { expect, test, type Locator } from "@playwright/test";

import { preparePage, register, uniqueUser } from "./helpers";

// Inspect the applied rule rather than racing an animationend event on slow CI.
async function expectOneShot(element: Locator, reduced: boolean) {
  if (reduced) {
    await expect(element).toHaveCSS("animation-name", "none");
    await expect(element).toHaveCSS("animation-delay", "0s");
    return;
  }
  await expect(element).not.toHaveCSS("animation-name", "none");
  await expect(element).toHaveCSS("animation-iteration-count", "1");
  const duration = await element.evaluate(node => parseFloat(getComputedStyle(node).animationDuration));
  expect(duration).toBeGreaterThan(0);
}

for (const mode of ["normal", "system", "in-app"] as const) {
  test(`Landing motion: ${mode} preference, keyboard navigation and retained reactions`, async ({ page }) => {
    await preparePage(page);
    // A saved "false" must not override a system request to reduce motion.
    await page.emulateMedia({ reducedMotion: mode === "system" ? "reduce" : "no-preference" });
    await page.addInitScript(saved => localStorage.setItem("incommon:reduce-motion", saved), String(mode === "in-app"));
    await page.goto("/");

    const demo = page.locator("#podglad");
    const feed = demo.getByRole("tab", { name: "Feed", exact: true });
    const messages = demo.getByRole("tab", { name: "Messages", exact: true });
    const like = demo.getByRole("button", { name: "Like post" });
    const save = demo.getByRole("button", { name: "Save post" });
    await expect(feed).toHaveAttribute("aria-selected", "true");
    await expectOneShot(page.locator("#landing-title .landing-ink"), mode !== "normal");
    await like.click();
    await save.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect(save).toHaveAttribute("aria-pressed", "true");

    // All three panels share a grid cell. Changing one should not move the
    // rest of the page, expose two sheets or take focus away from the tab.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const height = await demo.evaluate(node => node.clientHeight);
    await feed.press("ArrowRight");
    await expect(messages).toBeFocused();
    await expect(messages).toHaveAttribute("aria-selected", "true");
    await expect(demo.getByRole("tabpanel")).toHaveCount(1);
    await expect(like).toBeHidden();
    const reply = demo.getByRole("tabpanel").getByRole("listitem").last();
    await expect(reply).toBeVisible();
    await expectOneShot(reply, mode !== "normal");
    await expect(reply).toHaveCSS("opacity", "1");
    expect(await demo.evaluate(node => node.clientHeight)).toBe(height);

    await messages.press("ArrowLeft");
    await expect(feed).toBeFocused();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect(save).toHaveAttribute("aria-pressed", "true");
  });
}

test("Signed-in navigation follows live motion choices without moving keyboard focus", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await register(page, uniqueUser("motion"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/settings?section=appearance");
  const reduce = page.getByRole("switch", { name: "Reduce animations" });
  const trigger = page.getByRole("button", { name: "More", exact: true });
  const drawer = page.locator(".profile-drawer");

  async function checkDrawer(reduced: boolean) {
    await trigger.press("Enter");
    await expect(drawer).toBeVisible();
    await expectOneShot(drawer, reduced);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  // Booting with OS reduction must not turn it into a saved app override.
  await expect(reduce).toBeChecked();
  await checkDrawer(true);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(reduce).not.toBeChecked();
  await checkDrawer(false);
  await reduce.press("Space");
  await expect(reduce).toBeChecked();
  await checkDrawer(true);
  await reduce.press("Space");
  await expect(reduce).not.toBeChecked();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await checkDrawer(true);
});
