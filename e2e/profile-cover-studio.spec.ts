import { expect, test, type Locator, type Page } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

// A smooth, asymmetric image exposes an offset, a rotation, or the wrong
// object-fit mode. No remote fixture and no personal photo is needed.
async function gradientFile(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800; canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        pixels.data.set([30 + 200 * x / canvas.width, 16 + 214 * y / canvas.height,
          55 + 116 * (1 - x / canvas.width) * (1 - y / canvas.height), 255], i);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  return { name: "two-axis-cover.png", mimeType: "image/png", buffer: Buffer.from(encoded, "base64") };
}

// Sample inside each device preview (not its labels or frame).
async function snapshot(locator: Locator) {
  return locator.evaluate((node: HTMLCanvasElement) => {
    const ctx = node.getContext("2d")!;
    const result: number[] = [];
    for (const y of [.23, .77]) for (const x of [.09, .5, .91]) {
      result.push(...ctx.getImageData(Math.floor(x * node.width), Math.floor(y * node.height), 1, 1).data);
    }
    return { result, ratio: node.width / node.height };
  });
}

test("A banner can be canceled, cropped with the keyboard, and saved as previewed on both devices", async ({ page }) => {
  const account = await register(page, uniqueUser("crop"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings?section=profile");
  const editor = page.getByRole("region", { name: "Profile extras", exact: true });
  const picker = editor.getByLabel("Upload banner image", { exact: true });
  const file = await gradientFile(page);
  let presigns = 0;
  page.on("request", req => { if (new URL(req.url()).pathname.includes("upload.createPresignedUpload")) presigns++; });
  const dialog = page.getByRole("dialog", { name: "Crop image" });
  const phone = dialog.locator('canvas[data-cover-preview="phone"]');
  const desktop = dialog.locator('canvas[data-cover-preview="desktop"]');
  await picker.setInputFiles(file);
  await expect(phone).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Remove banner image" })).toHaveCount(0);
  expect(presigns).toBe(0);

  await picker.setInputFiles(file); // Choosing the same file must work after cancel.
  const stage = dialog.locator("[data-crop-stage]");
  await expect.poll(async () => (await snapshot(phone)).result[3]).toBe(255);
  const before = await snapshot(phone);
  await dialog.getByRole("slider", { name: "Zoom" }).press("ArrowRight");
  await stage.press("ArrowUp");
  await expect.poll(async () => (await snapshot(phone)).result).not.toEqual(before.result);
  const expected = { phone: await snapshot(phone), desktop: await snapshot(desktop) };
  expect(expected.phone.result).not.toEqual(expected.desktop.result);

  const [put] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "PUT" && new URL(response.url()).pathname.includes("/uploads/")),
    dialog.getByRole("button", { name: "Apply crop", exact: true }).click(),
  ]);
  expect(put.ok()).toBe(true);
  expect(presigns).toBeGreaterThan(0);
  await expect(editor.getByRole("button", { name: "Remove banner image" })).toBeVisible();
  await editor.getByRole("button", { name: "Save profile images and extras" }).click();
  await expect(page.getByText("Profile extras saved", { exact: true })).toBeVisible();
  await page.goto("/profile");
  const region = page.getByRole("region", { name: `${account.name}'s profile` });
  const cover = region.locator(".profile-cover img");
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(1);
  // Some browser engines omit Blob PUT bodies from postDataBuffer.
  // Read the actual saved object from storage instead of the in-flight
  // request, so verification also proves persistence and the profile URL.
  const assetUrl = await cover.evaluate((img: HTMLImageElement) => img.currentSrc || img.src);
  const asset = await page.request.get(assetUrl);
  expect(asset.ok()).toBe(true);
  const bytes = await asset.body();
  expect(bytes.byteLength).toBeGreaterThan(0);
  const contentType = asset.headers()["content-type"]?.split(";")[0] ?? put.request().headers()["content-type"];
  expect(contentType).toMatch(/^image\/(?:webp|png)$/);
  const exported = `data:${contentType};base64,${bytes.toString("base64")}`;
  for (const width of [320, 390, 768, 1440, 1920]) {
    await test.step(`The saved ${width}px profile shows the crop promised by the editor`, async () => {
      await page.setViewportSize({ width, height: 900 });
      const sample = await cover.evaluate(async (img: HTMLImageElement, data) => {
        // Sample the uploaded binary locally so an object-store CORS policy
        // cannot taint the canvas. Use the actual profile's rendered box.
        const source = new Image(); source.src = data; await source.decode();
        const rect = img.getBoundingClientRect();
        const w = Math.round(rect.width), h = Math.round(rect.height);
        const scale = Math.max(w / source.width, h / source.height);
        const cw = source.width * scale, ch = source.height * scale;
        const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(source, (w - cw) / 2, (h - ch) / 2, cw, ch);
        const result: number[] = [];
        for (const y of [.23, .77]) for (const x of [.09, .5, .91]) {
          result.push(...ctx.getImageData(Math.floor(x * w), Math.floor(y * h), 1, 1).data);
        }
        const style = getComputedStyle(img);
        return { result, width: w, ratio: w / h, fit: style.objectFit, position: style.objectPosition,
          siteOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      }, exported);
      const profileWidth = await region.evaluate(element => element.clientWidth);
      const preview = profileWidth < 560 ? expected.phone : expected.desktop;
      expect(sample.ratio).toBeCloseTo(preview.ratio, 1);
      expect(sample.fit).toBe("cover");
      expect(sample.position).toBe("50% 50%");
      // Interpolation and WebP/PNG export may round a few intensity levels.
      expect(Math.max(...sample.result.map((value, i) => Math.abs(value - preview.result[i]!)))).toBeLessThan(12);
      expect(sample.siteOverflow).toBeLessThanOrEqual(1);
    });
  }
});
