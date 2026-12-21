import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, newContext, postCard, publishPost, uniqueText, uniqueUser } from "./helpers";

test("a guest can read an eligible post, register and join that discussion before onboarding", async ({ browser }) => {
  const author = await newAccount(browser, "host");
  const text = uniqueText("Public discussion");
  let original: URL;
  try {
    await publishPost(author.page, text);
    await postCard(author.page, text).getByRole("link", { name: `View post by ${author.user.name}` }).click();
    await expect(author.page).toHaveURL(/\/posts\/[^/]+$/);
    original = new URL(author.page.url());
  } finally {
    await closeAccounts(author);
  }

  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    const api = process.env.VITE_SERVER_URL || "http://localhost:3000";
    await page.goto(new URL(`/s${original.pathname}?lang=en`, api).href);
    await expect(page.getByRole("article")).toContainText(text);
    await expect(page.getByRole("link", { name: "Open post" })).toHaveAttribute("href", original.href);
    await page.getByRole("link", { name: "Sign up to join the discussion" }).click();
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(original.pathname);

    const reader = uniqueUser("reader");
    await page.getByLabel("Name", { exact: true }).fill(reader.name);
    await page.getByLabel("Username", { exact: true }).fill(reader.username);
    await page.getByLabel("Email", { exact: true }).fill(reader.email);
    await page.getByLabel("Password", { exact: true }).fill(reader.password);
    await page.getByLabel("Confirm password").fill(reader.password);
    await page.getByRole("button", { name: "Sign Up", exact: true }).click();
    await expect(page).toHaveURL(original.href);
    await expect(postCard(page, text)).toBeVisible();

    // Setup remains available after reading; returning didn't dismiss it.
    await page.goto("/home");
    await expect(page.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});
