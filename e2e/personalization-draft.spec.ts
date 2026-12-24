import { expect, test } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

test("A bad personalization import preserves the mobile draft; only Save persists it", async ({ page }) => {
  await register(page, uniqueUser("prefs"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings?section=appearance");
  await page.locator("#settings-panel-appearance").getByRole("link", { name: "Personalize", exact: true }).click();
  await expect(page).toHaveURL(/\/personalize$/);

  const color = page.getByRole("textbox", { name: "Accent color", exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const original = await color.inputValue();
  await color.fill("#086BAA");
  await page.getByLabel("Import settings (JSON)", { exact: true }).filter({ visible: false }).setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{invalid JSON"),
  });
  await expect(page.getByText("That file is not valid personalization JSON.")).toBeVisible();
  await expect(color).toHaveValue("#086BAA");
  await expect(save).toBeEnabled();

  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(color).toHaveValue(original);
  await expect(save).toBeDisabled();
  await color.fill("#086BAA");
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByText("Personalization saved and synced")).toBeVisible();
  await page.reload();
  // Saved hex is normalized by the API; casing is not a color change.
  await expect(color).toHaveValue(/^#086baa$/i);
});
