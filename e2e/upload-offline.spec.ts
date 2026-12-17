import { expect, test } from "@playwright/test";
import { PNG_1X1, gotoProfile, openControlledLanding, postCard, register, uniqueText } from "./helpers";

test("publish an uploaded image and read it back from storage", { tag: "@p0-upload" }, async ({ page }) => {
  const user = await register(page);
  const text = uniqueText("Image post");
  const description = uniqueText("Uploaded pixel");
  const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
  const form = page.locator("form").filter({ has: editor });
  await editor.fill(text);
  await form.getByRole("button", { name: "Image", exact: true }).click();
  const panel = form.getByRole("group", { name: "Image", exact: true });
  const uploaded = page.waitForResponse((response) =>
    response.request().method() === "PUT" && new URL(response.url()).pathname.includes("/uploads/"),
  );
  await panel.locator('input[type="file"]:not([multiple])').setInputFiles({
    name: "e2e.png", mimeType: "image/png", buffer: PNG_1X1,
  });
  const response = await uploaded;
  expect(response.ok(), "S3 PUT must succeed").toBe(true);
  await panel.getByLabel("Alt text").fill(description);
  await form.getByRole("button", { name: "Post", exact: true }).click();
  await expect(postCard(page, text)).toBeVisible();
  await gotoProfile(page, user.username);
  const image = postCard(page, text).getByRole("img", { name: description });
  // Visibility alone does not trigger native lazy loading off-screen.
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty("naturalWidth", 1);
  const src = new URL((await image.getAttribute("src"))!);
  expect(src.pathname.split("/uploads/")[1]).toBe(new URL(response.url()).pathname.split("/uploads/")[1]);
});

test("The cached landing page survives an offline reload", async ({ page, context }) => {
  await openControlledLanding(page);
  // Only a controlled visit passes the hashed JS and CSS through the asset cache.
  await page.reload();
  const heading = page.locator("#landing-title");
  await expect(heading).toBeVisible();
  const title = await heading.innerText();
  try {
    await context.setOffline(true);
    await page.reload();
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText(title);
    await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
