import { expect, test } from "@playwright/test";

import { register } from "./helpers";

test("A pending PWA update leaves the mobile audience picker and navigation usable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await register(page);
  // Expose the browser state that normally requires two different deployments.
  // The actual prompt, application, select portal and hit-testing run unmodified.
  await page.addInitScript(() => {
    const workers = navigator.serviceWorker;
    const registration = Object.assign(new EventTarget(), {
      waiting: Object.assign(new EventTarget(), { state: "installed" }),
      installing: null,
      update: async () => {},
    });
    Object.defineProperty(workers, "getRegistration", { value: async () => registration });
    Object.defineProperty(workers, "controller", { get: () => ({ state: "activated" }) });
  });
  await page.reload();
  const prompt = page.getByRole("status", { name: "A new version is ready", exact: true });
  const later = prompt.getByRole("button", { name: "Later", exact: true });
  await expect(later).toBeInViewport();
  const nav = page.getByRole("navigation", { name: "Primary navigation", exact: true });
  const navTop = await nav.evaluate((el) => el.getBoundingClientRect().top);
  expect(await prompt.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(navTop);

  const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
  const form = page.locator("form").filter({ has: editor });
  // Open the controls by keyboard; select the option by pointer below.
  await form.getByRole("button", { name: "Options", exact: true }).press("Enter");
  const audience = form.getByRole("combobox", { name: "Who can see this" });
  await audience.press("Enter");
  const list = page.getByRole("listbox", { name: "Who can see this" });
  await expect(list).toBeVisible();
  expect(await prompt.evaluate((el) => Number(getComputedStyle(el).zIndex)))
    .toBeLessThan(await list.evaluate((el) => Number(getComputedStyle(el).zIndex)));
  await list.getByRole("option", { name: "Only me", exact: true }).click();
  await expect(audience).toHaveText("Only me");

  await later.click();
  await expect(prompt).toHaveCount(0);
  await nav.getByRole("link", { name: "Messages", exact: true }).click();
  await expect(page).toHaveURL(/\/messages\/?$/);
});
