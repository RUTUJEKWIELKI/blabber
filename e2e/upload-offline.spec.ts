import { expect, test } from "@playwright/test";
import { PNG_1X1, gotoProfile, postCard, register, uniqueText } from "./helpers";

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
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty("naturalWidth", 1);
  const src = new URL((await image.getAttribute("src"))!);
  expect(src.pathname.split("/uploads/")[1]).toBe(new URL(response.url()).pathname.split("/uploads/")[1]);
});

test("Show the offline page after losing the network connection", async ({ page, context }) => {
  await page.goto("/");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("body")).toContainText(/offline|brak połączenia|no connection/i);
  await context.setOffline(false);
});
