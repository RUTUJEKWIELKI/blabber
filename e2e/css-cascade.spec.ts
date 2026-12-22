import { expect, test } from "@playwright/test";

// Exercise the actual built stylesheets. Unit tests and the Vite dev server
// do not reproduce the production order of split route and entry CSS.
for (const path of ["/", "/login"]) {
  test(`Production utilities override resets on direct navigation to ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: "load" });
    await expect(page.getByRole("heading").first()).toBeVisible();
    const result = await page.evaluate(() => {
      const container = document.createElement("div");
      container.className = "absolute top-0 pointer-events-none opacity-0";
      container.setAttribute("aria-hidden", "true");
      const button = document.createElement("button");
      button.tabIndex = -1;
      button.className = "bg-primary px-4 py-2 font-semibold";
      const image = document.createElement("img");
      image.className = "hidden";
      container.append(button, image);
      document.body.append(container);
      try {
        const style = getComputedStyle(button);
        return {
          padding: parseFloat(style.paddingInlineStart),
          weight: Number(style.fontWeight),
          hidden: getComputedStyle(image).display,
        };
      } finally {
        container.remove();
      }
    });
    expect(result.padding).toBeGreaterThan(0);
    expect(result.weight).toBe(600);
    expect(result.hidden).toBe("none");
  });
}
