import { expect, type Page } from "@playwright/test";

export function uniqueUser(prefix = "e2e") {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  return {
    name: `E2E ${suffix}`,
    username: `${prefix}_${suffix}`.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 30),
    email: `${prefix}-${suffix}@example.test`,
    password: "e2e-password-12345",
  };
}

export async function register(page: Page, user = uniqueUser()) {
  await page.goto("/register");
  await page.getByLabel(/name|imię/i).first().fill(user.name);
  const username = page.getByLabel(/username|nazwa użytkownika/i);
  if (await username.count()) await username.first().fill(user.username);
  await page.getByLabel(/e-?mail/i).first().fill(user.email);
  await page.getByLabel(/password|hasło/i).first().fill(user.password);
  await page.getByRole("button", { name: /sign up|register|zarejestruj|utwórz/i }).click();
  await expect(page).toHaveURL(/\/(home|onboarding)?$/, { timeout: 15_000 });
  return user;
}
