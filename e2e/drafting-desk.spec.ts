import { expect, test } from "@playwright/test";

import { register, uniqueText } from "./helpers";

test("the writing desk keeps its audience and draft when switching formats across screen sizes", async ({ page }) => {
  await register(page);
  const desk = page.getByRole("form", { name: "New post", exact: true });
  const text = desk.getByRole("textbox", { name: "Write a post", exact: true });
  const draft = uniqueText("Unpublished working copy");
  await text.fill(draft);
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const formats = desk.getByRole("group", { name: "Post type" });
    for (const label of ["Article", "Thread", "Single post"]) {
      const mode = formats.getByRole("button", { name: label, exact: true });
      await mode.click();
      await expect(mode).toHaveAttribute("aria-pressed", "true");
      await expect(text).toHaveValue(draft);
      const bounds = await mode.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    await expect.poll(() => desk.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await desk.getByRole("button", { name: "Who can see this: Everyone" }).click();
  const visibility = desk.getByRole("combobox", { name: "Who can see this" });
  await expect(visibility).toBeFocused();
  await visibility.click();
  await page.getByRole("option", { name: "Only me" }).click();
  await page.keyboard.press("Escape");
  await expect(desk.getByRole("button", { name: "Who can see this: Only me" })).toBeFocused();
  await desk.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(desk.getByRole("region", { name: "Preview" })).toContainText(draft);
  await page.reload();
  await expect(text).toHaveValue(draft);
  await expect(desk.getByRole("button", { name: "Who can see this: Only me" })).toBeVisible();
});
