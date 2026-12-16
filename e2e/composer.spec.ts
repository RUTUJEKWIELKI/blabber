import { expect, test } from "@playwright/test";

import { postCard, register, uniqueText, uniqueUser } from "./helpers";

test("composer: restore a draft and its audience, then publish and edit on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await register(page, uniqueUser("compose"));
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await expect(page).toHaveURL(/\/home/);

  const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
  const form = page.locator("form").filter({ has: editor });
  const submit = form.getByRole("button", { name: "Post", exact: true });
  const options = form.getByRole("button", { name: "Options", exact: true });
  const audience = form.getByRole("combobox", { name: "Who can see this" });
  await editor.fill("   ");
  await expect(submit).toBeDisabled();

  const draft = uniqueText("Mobile draft");
  const emoji = "👩🏽‍💻🇵🇱";
  const text = draft + emoji;
  await editor.fill(draft);
  // Like an OS picker, insert Unicode through input, without a keydown.
  await editor.press("End");
  await page.keyboard.insertText(emoji);
  await expect(editor).toHaveValue(text);
  await expect(editor).toBeFocused();
  if (await page.evaluate(() => CSS.supports("font-tech(color-COLRv0)"))) {
    await expect(editor).toHaveCSS("font-family", /Twemoji/i);
    await expect.poll(() => page.evaluate(() =>
      Array.from(document.fonts).some(face => /twemoji/i.test(face.family) && face.status === "loaded"),
    )).toBe(true);
  }
  const preview = form.getByRole("button", { name: "Preview", exact: true });
  await preview.click();
  await expect(form.getByRole("region", { name: "Preview" })).toContainText(text);
  await preview.click();
  await options.click();
  await audience.click();
  for (const name of ["Everyone", "Friends only", "Close friends only", "One friend list", "Only me"]) {
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("option", { name: "Only me", exact: true }).click();
  await expect(audience).toHaveText("Only me");
  await page.reload();
  await expect(editor).toHaveValue(text);
  await expect(form.getByText("Only me", { exact: true }).first()).toBeVisible();
  if (!(await audience.isVisible())) await options.click();
  await expect(audience).toHaveText("Only me");
  await expect.poll(() => form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  await audience.click();
  await page.getByRole("option", { name: "Everyone", exact: true }).click();
  await submit.click();
  const post = postCard(page, text);
  await expect(post).toBeVisible();
  await expect(editor).toHaveValue("");

  await post.getByRole("button", { name: "More post actions" }).click();
  await page.getByRole("menuitem", { name: "Edit post", exact: true }).click();
  const edit = page.getByRole("textbox", { name: "Edit post", exact: true });
  await expect(edit).toHaveValue(text);
  const updated = uniqueText("Edited post");
  await edit.fill(updated);
  await page.locator("form").filter({ has: edit }).getByRole("button", { name: "Save", exact: true }).click();
  // The article also contains the draft while editing. Wait for save to
  // finish before asserting the persisted post and reloading the page.
  await expect(edit).toHaveCount(0);
  await expect(postCard(page, updated)).toBeVisible();
  await page.reload();
  await expect(editor).toHaveValue("");
  await expect(postCard(page, updated)).toBeVisible();
});
