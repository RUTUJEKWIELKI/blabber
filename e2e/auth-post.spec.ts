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
  await page.goto("/settings");
  await page.getByText("Polski").first().click();
  await expect(page.getByText(/ustawienia/i).first()).toBeVisible();
});
