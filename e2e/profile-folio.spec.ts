import { expect, test } from "@playwright/test";

import { PNG_1X1, register, uniqueUser } from "./helpers";

test("Profile: identity, actions and readable section tabs fit narrow and wide layouts", async ({ page }) => {
  const account = uniqueUser("folio");
  await register(page, account);
  await page.goto("/profile");
  const profile = page.getByRole("region", { name: `${account.name}'s profile` });
  const title = profile.getByRole("heading", { name: account.name, exact: true });
  const tabs = page.getByRole("tablist", { name: "Profile content" });
  await expect(title).toBeVisible();
  await expect(profile.getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/settings?section=profile");
  await expect(tabs.getByRole("tab")).toHaveCount(5);

  for (const width of [320, 768, 1440]) {
    await test.step(`The profile and all five tab labels fit at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await profile.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const scope of [profile, tabs]) {
        expect(await scope.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      for (const tab of await tabs.getByRole("tab").all()) {
        const label = tab.locator("span").last();
        const rect = await label.boundingBox();
        expect(rect?.width ?? 0).toBeGreaterThan(1);
      }
    });
  }

  await page.setViewportSize({ width: 320, height: 900 });
  await tabs.getByRole("tab", { name: "Bookmarks" }).click();
  await expect(tabs.getByRole("tab", { name: "Bookmarks" })).toHaveAttribute("aria-selected", "true");
  await profile.getByRole("button", { name: "View as someone else" }).click();
  await expect(tabs.getByRole("tab", { name: "Bookmarks" })).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Posts", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("Profile: navigation, direct refresh and legacy routes converge on the stable account ID", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = await register(page, uniqueUser("profile-id"));
  const link = page.getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Profile", exact: true });
  await expect(link).toHaveAttribute("href", /^\/profile\/[A-Za-z0-9_-]+$/);
  const canonical = (await link.getAttribute("href"))!;
  const accountId = canonical.split("/").at(-1)!;
  await link.click();
  await expect(page).toHaveURL(url => url.pathname === canonical);
  await expect(page.getByRole("heading", { name: account.name, exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(url => url.pathname === canonical);
  await expect(page.getByRole("link", { name: "Edit profile" })).toBeVisible();
  for (const oldPath of ["/profile", `/users/${accountId}`]) {
    const res = await page.goto(oldPath);
    expect(res?.ok()).toBe(true);
    await expect(page).toHaveURL(url => url.pathname === canonical);
    await expect(page.getByRole("heading", { name: account.name, exact: true })).toBeVisible();
  }
});

test("Profile: a decorative cover stays compact without shrinking an uploaded cover", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = await register(page, uniqueUser("cover"));
  await page.goto("/profile");
  const profile = page.getByRole("region", { name: `${account.name}'s profile` });
  const cover = profile.locator(".profile-cover");
  await expect(cover).toBeVisible();
  await expect(cover.locator("img")).toHaveCount(0);
  const decorativeHeight = await cover.evaluate((element) => element.getBoundingClientRect().height);
  expect(decorativeHeight).toBeGreaterThan(0);
  expect(decorativeHeight).toBeLessThanOrEqual(112);

  await profile.getByRole("link", { name: "Edit profile" }).click();
  const editor = page.getByRole("region", { name: "Profile extras", exact: true });
  await editor.getByLabel("Upload banner image", { exact: true }).setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: PNG_1X1,
  });
  // Keeping the original is explicit; merely choosing a file must never upload it.
  await page.getByRole("dialog", { name: "Crop image" }).getByRole("button", { name: "Use original", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Remove banner image", exact: true })).toBeVisible();
  const previewImage = editor.getByRole("figure", { name: "Live preview", exact: true })
    .locator("figure[aria-hidden='true'] img");
  await expect(previewImage).toHaveJSProperty("naturalWidth", 1);
  const uploadedUrl = await previewImage.getAttribute("src");
  expect(uploadedUrl).toBeTruthy();

  // Save the editor that owns the banner, not the adjacent layout/details form.
  await editor.getByRole("button", { name: "Save profile images and extras", exact: true }).click();
  await expect(page.getByText("Profile extras saved", { exact: true })).toBeVisible();

  await page.goto("/profile");
  const savedImage = cover.locator("img");
  await expect(savedImage).toHaveAttribute("src", uploadedUrl!);
  await expect(savedImage).toHaveJSProperty("naturalWidth", 1);
  expect(await cover.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(decorativeHeight);
});

test("Profile QR keeps a long unbroken profile name and close control visible on phones", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 470 });
  const account = { ...uniqueUser("qr"), name: "AlexanderthephotographeranddesignerfromGdansk" };
  await register(page, account);
  await page.goto("/profile");
  const opener = page.getByRole("button", { name: "Profile QR", exact: true });
  await opener.click();
  const title = `${account.name} on incommon`;
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  const close = dialog.getByRole("button", { name: "Close dialog", exact: true });
  await expect(dialog.getByRole("img", { name: title, exact: true })).toBeVisible();
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await expect(async () => {
    const [frame, heading, button] = await Promise.all([
      dialog.boundingBox(),
      dialog.getByRole("heading", { name: title, exact: true }).boundingBox(),
      close.boundingBox(),
    ]);
    if (!frame || !heading || !button) throw new Error("Missing QR dialog header");
    expect(heading.x).toBeGreaterThanOrEqual(frame.x);
    expect(heading.x + heading.width).toBeLessThanOrEqual(button.x);
    expect(button.x + button.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  }).toPass({ timeout: 5000 });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
