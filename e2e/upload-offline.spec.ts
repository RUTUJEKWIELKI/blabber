import { expect, test } from "@playwright/test";
import { register } from "./helpers";

// Upload wymaga MinIO/S3 z compose; offline wymaga service workera.
test("upload zdjęcia do posta (MinIO)", async ({ page }) => {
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

test("offline: strona offline po utracie sieci", async ({ page, context }) => {
  await page.goto("/");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("body")).toContainText(/offline|brak połączenia|no connection/i);
  await context.setOffline(false);
});
