import { expect, test, type Locator, type Page } from "@playwright/test";

import { register, uniqueUser } from "./helpers";

type Point = { x: number; y: number };

async function position(layer: Locator): Promise<Point> {
  return layer.evaluate((node: HTMLElement) => {
    if (!node.style.left.endsWith("%") || !node.style.top.endsWith("%")) {
      throw new Error("Expected an independently positioned story layer");
    }
    return { x: parseFloat(node.style.left), y: parseFloat(node.style.top) };
  });
}

// Compare percentages, not CSS pixels: the viewer and editor have different
// canvas sizes. A small tolerance covers subpixel rounding on real devices.
async function expectPosition(layer: Locator, target: Point) {
  await expect.poll(async () => {
    const { x, y } = await position(layer);
    return Math.max(Math.abs(x - target.x), Math.abs(y - target.y));
  }).toBeLessThan(1.25);
}

async function drag(page: Page, start: Point, end: Point, touch: boolean) {
  if (touch) {
    // Pixel 7 runs Chromium. Send real touch input so pointer capture, scrolling
    // and pointerup semantics are exercised, not just a synthetic DOM event.
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
      for (let step = 1; step <= 5; step++) {
        const x = start.x + (end.x - start.x) * step / 5;
        const y = start.y + (end.y - start.y) * step / 5;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach();
    }
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 5 });
    await page.mouse.up();
  }
}

test("move a story sticker on the canvas, undo a whole gesture and publish its position", async ({ page, baseURL }, testInfo) => {
  // This scenario creates an account and publishes. Refuse non-local targets.
  for (const url of [baseURL, process.env.VITE_SERVER_URL].filter((s): s is string => !!s)) {
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(new URL(url).hostname);
  }
  const user = await register(page, uniqueUser("sticker"));
  const feedMenu = page.locator(".stream-toolbar").getByRole("button", { name: "More…", exact: true });
  const stories = page.getByRole("menuitem", { name: "Stories", exact: true });
  await feedMenu.click();
  await stories.click();
  const bar = page.getByRole("region", { name: "Stories", exact: true });
  await bar.getByRole("button", { name: "Add story", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add story", exact: true });
  await editor.getByRole("button", { name: "Stickers", exact: true }).click();
  await editor.getByRole("button", { name: "Add sticker: 🔥", exact: true }).click();
  const sticker = editor.getByRole("button", { name: "Sticker: 🔥", exact: true });
  const layer = sticker.locator("..");
  await expect(sticker).toHaveAttribute("aria-pressed", "true");
  const original = await position(layer);

  async function move(dx: number, dy: number) {
    await sticker.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const item = await sticker.boundingBox();
    const canvas = await layer.locator("..").boundingBox();
    if (!item || !canvas) throw new Error("Sticker or canvas is not visible");
    const start = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
    const end = { x: start.x + canvas.width * dx / 100, y: start.y + canvas.height * dy / 100 };
    await drag(page, start, end, testInfo.project.use.hasTouch === true);
    const target = { x: original.x + dx, y: original.y + dy };
    await expectPosition(layer, target);
  }

  await move(16, 11);
  await editor.getByRole("button", { name: "Undo last layer change", exact: true }).click();
  await expectPosition(layer, original);
  await move(-18, 12);
  const dragged = await position(layer);
  await sticker.press("Shift+ArrowRight");
  await expectPosition(layer, { x: dragged.x + 10, y: dragged.y });
  const finalPosition = await position(layer);
  await editor.getByRole("button", { name: "Publish story", exact: true }).click();
  await expect(editor).toHaveCount(0);

  // Reload first, to verify the server-backed position, not local preview state.
  await page.reload();
  await feedMenu.click();
  await stories.click();
  const viewerName = `View ${user.name}'s story`;
  await bar.getByRole("button", { name: viewerName, exact: true }).click();
  const viewer = page.getByRole("dialog", { name: viewerName, exact: true });
  const published = viewer.locator("span[aria-hidden='true']").filter({ hasText: /^🔥$/ });
  await expect(published).toBeVisible();
  await expectPosition(published, finalPosition);
});
