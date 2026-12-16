import { expect, test } from "@playwright/test";
import { register } from "./helpers";

// Uploads require MinIO/S3 from Compose; offline mode needs a service worker.
test("Upload an image to a post (MinIO)", async ({ page }) => {
  await register(page);
  await page.goto("/home");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  const input = page.locator('input[type="file"][accept*="image"]').first();
  await input.setInputFiles({ name: "e2e.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("img").first()).toBeVisible({ timeout: 15_000 });
});

test("Show the offline page after losing the network connection", async ({ page, context }) => {
  await page.goto("/");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("body")).toContainText(/offline|brak połączenia|no connection/i);
  await context.setOffline(false);
});
