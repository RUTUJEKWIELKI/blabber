import { expect, test } from "@playwright/test";
import { gotoProfile, postCard, publishPost, register, uniqueText, uniqueUser } from "./helpers";

test("register and publish a post", { tag: ["@p0-signup", "@p0-publish"] }, async ({ page }) => {
  const author = await register(page);
  const text = uniqueText("E2E post");
  await publishPost(page, text);
  // A local optimistic card does not prove that the server stored the post.
  await gotoProfile(page, author.username);
  await expect(postCard(page, text)).toBeVisible();
});

test("language: switch the interface to Polish and back to English", async ({ page }) => {
  await register(page, uniqueUser("lang"));
  await page.goto("/settings?section=appearance");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "Polski" }).click();
  const phone = await page.evaluate(() => matchMedia("(width < 48rem)").matches);
  await expect(page.getByRole("heading", { level: 1, name: phone ? "Wygląd" : "Ustawienia", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Język" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: phone ? "Appearance" : "Settings", exact: true })).toBeVisible();
});
