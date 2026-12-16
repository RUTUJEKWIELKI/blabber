import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, postCard, uniqueText } from "./helpers";

test("Only me: a signed-in non-owner cannot open the author's link", {
  tag: "@p0-audience",
}, async ({ browser }) => {
  const author = await newAccount(browser, "owner");
  const viewer = await newAccount(browser, "viewer");
  try {
    const canary = uniqueText("Synthetic audience check");
    const page = author.page;
    const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
    const form = page.locator("form").filter({ has: editor });
    await editor.fill(canary);
    await form.getByRole("button", { name: "Options", exact: true }).click();
    const audience = form.getByRole("combobox", { name: "Who can see this" });
    await audience.click();
    await page.getByRole("option", { name: "Only me", exact: true }).click();
    await expect(audience).toHaveText("Only me");
    await form.getByRole("button", { name: "Post", exact: true }).click();

    // A missing post or broken deep link must not count as a successful denial.
    await postCard(page, canary).getByRole("link", { name: `View post by ${author.user.name}` }).click();
    await expect(page).toHaveURL(/\/posts\/[^/]+$/);
    await page.reload();
    await expect(postCard(page, canary)).toBeVisible();

    const [response] = await Promise.all([
      viewer.page.waitForResponse((result) =>
        result.request().method() === "GET" && new URL(result.url()).pathname.includes("post.byId"),
      ),
      viewer.page.goto(page.url()),
    ]);
    const methods = new URL(response.url()).pathname.split("/").at(-1)!.split(",");
    const result = await response.json();
    const entry = Array.isArray(result) ? result[methods.indexOf("post.byId")] : result;
    expect(entry?.error?.data?.code).toBe("NOT_FOUND");
    // Assert a boolean; never print a response body in diagnostics.
    expect(JSON.stringify(result).includes(canary)).toBe(false);
    await expect(viewer.page.getByRole("heading", { name: "This post is not available" })).toBeVisible();
    await expect(viewer.page.getByText(canary, { exact: true })).toHaveCount(0);
  } finally {
    await closeAccounts(author, viewer);
  }
});
