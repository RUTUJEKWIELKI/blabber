import { expect, test } from "@playwright/test";
import { publishPost, register, uniqueText, uniqueUser } from "./helpers";

test("register and publish a post", async ({ page }) => {
  await register(page);
  await publishPost(page, uniqueText("E2E post"));
});

test("language: switch the interface to Polish and back to English", async ({ page }) => {
  await register(page, uniqueUser("lang"));
  await page.goto("/settings?section=appearance");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "Polski" }).click();
  await expect(page.getByRole("heading", { name: "Ustawienia", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Język" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});
