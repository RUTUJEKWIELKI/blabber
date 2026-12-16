import { expect, test } from "@playwright/test";
import { register, uniqueUser } from "./helpers";

test("rejestracja i publikacja posta", async ({ page }) => {
  await register(page);
  await page.goto("/home");
  const text = `E2E post ${Date.now()}`;
  await page.getByPlaceholder(/what|co|share|napisz/i).first().fill(text);
  await page.getByRole("button", { name: /^post$|opublikuj|publish/i }).click();
  await expect(page.getByText(text)).toBeVisible({ timeout: 15_000 });
});

test("języki: przełączenie na polski zmienia UI", async ({ page }) => {
  await register(page, uniqueUser("lang"));
  // Registration can briefly show /home before the first-run redirect.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);
  await page.goto("/settings?section=appearance");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "Polski" }).click();
  await expect(page.getByRole("heading", { name: "Ustawienia", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Język" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});
