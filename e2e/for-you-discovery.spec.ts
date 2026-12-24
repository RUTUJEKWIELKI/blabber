import { expect, test } from "@playwright/test";
import { register, uniqueUser } from "./helpers";

test("Home: new voices is a deliberate choice, never the Following order", async ({ page }, testInfo) => {
  await register(page, uniqueUser("newvoices"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home");
  await page.getByRole("tab", { name: "For you", exact: true }).click();
  await page.getByRole("button", { name: "Filter posts" }).click();
  const sorter = page.getByRole("combobox", { name: "Sort posts" });
  await expect(sorter).toHaveText(/Recommended/);
  await sorter.click();
  const response = page.waitForResponse(r => r.url().includes("post.list") &&
    decodeURIComponent(r.url()).includes('"sort":"discovery"') && r.ok());
  await page.getByRole("option", { name: "New voices", exact: true }).click();
  await response;
  await expect(page.getByText("Make room for smaller creators who post about your interests.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.E2E_CAPTURE_DISCOVERY === "true") {
    const path = testInfo.outputPath("new-voices-mobile.png");
    await page.screenshot({ path, animations: "disabled" });
    await testInfo.attach("new-voices-mobile", { path, contentType: "image/png" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(sorter).toBeVisible();
    const desktop = testInfo.outputPath("new-voices-desktop.png");
    await page.screenshot({ path: desktop, animations: "disabled" });
    await testInfo.attach("new-voices-desktop", { path: desktop, contentType: "image/png" });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.getByRole("tab", { name: "Following", exact: true }).click();
  await page.getByRole("button", { name: "Filter posts" }).click();
  await expect(sorter).toHaveText(/Latest/);
  await sorter.click();
  await expect(page.getByRole("option", { name: "New voices" })).toHaveCount(0);
});

test("Home: live control entry point saves, survives reload and resets the private choice", async ({ page }) => {
  test.skip(process.env.FOR_YOU_PREFERENCES_ENABLED !== "true" || process.env.VITE_FOR_YOU_PREFERENCES_ENABLED !== "true",
    "An explicit server and web build rollout is required.");
  await register(page, uniqueUser("voiceprefs"));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/home");
  await page.getByRole("tab", { name: "For you", exact: true }).click();
  await page.getByRole("button", { name: "Filter posts" }).click();
  await page.getByRole("link", { name: "Discovery", exact: true }).click();
  await expect(page).toHaveURL(/section=discovery#feed-preferences/);
  const form = page.locator("#feed-preferences");
  const polish = form.getByRole("checkbox", { name: "Polski", exact: true });
  await polish.check();
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("status")).toBeVisible();
  await page.reload();
  await expect(polish).toBeChecked();
  await form.getByRole("button", { name: "Reset preferences" }).click();
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("status")).toBeVisible();
  await page.reload();
  await expect(polish).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
