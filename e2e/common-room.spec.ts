import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, openDm, register } from "./helpers";

test("Common Room and inbox stay usable from 320px to a wide desktop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const title = page.getByRole("heading", { name: "The Common Room" });
  const doors = page.getByRole("navigation", { name: "Room shortcuts" });
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(title).toBeVisible();
    await expect(doors.getByRole("link", { name: "Spaces", exact: true })).toBeVisible();
    await expect(doors.getByRole("link", { name: "Friends", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width === 320 || width === 1440) {
      const feedTools = page.locator(".stream-toolbar");
      const directStories = feedTools.getByRole("button", { name: "Stories", exact: true });
      if (width === 320) {
        await expect(directStories).toBeHidden();
        await feedTools.getByRole("button", { name: "More…", exact: true }).press("Enter");
        const notes = page.getByRole("menuitem", { name: "Notes", exact: true });
        await expect(notes).toBeVisible();
        await notes.click();
        await expect(page.locator("#feed-notes-panel")).toBeVisible();
        await feedTools.getByRole("tab", { name: "For you" }).click();
        await expect(page.locator("#feed-notes-panel")).toBeHidden();
      } else {
        await directStories.click();
        await expect(directStories).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator("#feed-stories-panel")).toBeVisible();
        await directStories.click();
        await expect(page.locator("#feed-stories-panel")).toBeHidden();
      }
    }
    if (width >= 1440) {
      await test.step(`The masthead, feed controls and composer share one compact reading column at ${width}px`, async () => {
        const masthead = page.locator(".room-masthead");
        const toolbar = page.locator(".stream-toolbar");
        const composer = page.locator("form").filter({
          has: page.getByRole("textbox", { name: "Write a post", exact: true }),
        });
        await expect(composer).toBeVisible();
        await masthead.evaluate(() => document.fonts.ready.then(() => undefined));
        const [heading, controls, form] = await Promise.all(
          [masthead, toolbar, composer].map((element) => element.boundingBox()),
        );
        if (!heading || !controls || !form) throw new Error("Missing shared Home column");
        expect(heading.height).toBeLessThanOrEqual(185);
        for (const section of [controls, form]) {
          expect(Math.abs(section.x - heading.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(section.x + section.width - (heading.x + heading.width))).toBeLessThanOrEqual(1);
        }
      });
    }
  }
  await page.setViewportSize({ width: 320, height: 780 });
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Messages", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
  const unread = page.getByRole("button", { name: "Unread", exact: true });
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("You’re all caught up.", { exact: true })).toBeVisible();
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("Common Room: hiding the header persists without interrupting the feed or composer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const filters = page.getByRole("button", { name: "Filter posts", exact: true });
  const header = page.getByRole("navigation", { name: "Room shortcuts" });
  const showHeader = page.getByRole("switch", { name: "Show Common Room header", exact: true });
  const following = page.getByRole("tab", { name: "Following", exact: true });
  const composer = page.getByRole("textbox", { name: "Write a post", exact: true });
  const pageHeading = page.getByRole("main").getByRole("heading", { level: 1 });

  await expect(header).toBeVisible();
  await following.click();
  await composer.fill("Draft written before hiding the header");
  await filters.click();
  await expect(showHeader).toHaveAttribute("aria-checked", "true");
  await showHeader.click();
  await expect(showHeader).toHaveAttribute("aria-checked", "false");
  await expect(header).toBeHidden();
  await expect(pageHeading).toHaveCount(1);
  await expect(following).toHaveAttribute("aria-selected", "true");
  await expect(composer).toHaveValue("Draft written before hiding the header");
  await composer.clear();

  await page.reload();
  await expect(following).toHaveAttribute("aria-selected", "true");
  await expect(composer).toBeEditable();
  await expect(header).toBeHidden();
  await expect(pageHeading).toHaveCount(1);
  await filters.click();
  await expect(showHeader).toHaveAttribute("aria-checked", "false");
  await showHeader.click();
  await expect(showHeader).toHaveAttribute("aria-checked", "true");
  await expect(header).toBeVisible();

  await page.reload();
  await expect(header).toBeVisible();
  await expect(following).toHaveAttribute("aria-selected", "true");
});

test("Common Room on a phone opens the full thread instead of an invisible mini window", async ({ browser }) => {
  const author = await newAccount(browser, "miniauthor");
  const peer = await newAccount(browser, "minipeer");
  try {
    await openDm(author.page, peer.user.username);
    const thread = author.page.url();
    await author.page.setViewportSize({ width: 390, height: 844 });
    await author.page.goto("/messages");
    await author.page.getByRole("button", { name: "Conversation actions: " + peer.user.name }).click();
    await author.page.getByRole("menuitem", { name: "Open in mini window" }).click();
    await expect(author.page.getByText("The mini window needs a wider screen. Open the full conversation here.", { exact: true })).toBeVisible();
    await expect(author.page).toHaveURL(thread);
  } finally {
    await closeAccounts(author, peer);
  }
});

test("Explore opens with the community directory and archive pages reflow on phones", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await register(page);
  await page.goto("/explore");
  const directory = page.getByRole("navigation", { name: "Community", exact: true });
  const spaces = directory.getByRole("link", { name: /^Spaces/ });
  await expect(spaces).toBeVisible();
  const top = page.getByRole("tab", { name: "Top this week" });
  await expect(top).toBeAttached();
  expect(await spaces.evaluate((link) =>
    Boolean(link.compareDocumentPosition(document.getElementById("explore-posts-top")!) & Node.DOCUMENT_POSITION_FOLLOWING),
  )).toBe(true);
  await page.getByRole("tab", { name: "Latest", exact: true }).click();
  await expect(page).toHaveURL(/[?&]tab=latest/);
  await expect(page.getByRole("tab", { name: "Latest", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.goto("/explore?tab=latest");
  const latest = page.getByRole("tab", { name: "Latest", exact: true });
  await expect(latest).toHaveAttribute("aria-selected", "true");
  expect(await latest.evaluate((button) =>
    Boolean(button.compareDocumentPosition(document.querySelector(".room-directory")!) & Node.DOCUMENT_POSITION_FOLLOWING),
  )).toBe(true);
  for (const [path, title] of [["bookmarks", "Bookmarks"], ["drafts", "Drafts"], ["notifications", "Notifications"]]) {
    await page.goto("/" + path);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

test("Key secondary pages keep one main landmark and fit a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await register(page);
  for (const [path, title] of [
    ["/search", "Search"],
    ["/spaces", "Spaces"],
    ["/developers", "Developer settings"],
    ["/status", "Status"],
  ] as const) {
    await test.step(`${title} opens directly without sideways scrolling`, async () => {
      await page.goto(path);
      const main = page.getByRole("main");
      await expect(main).toHaveCount(1);
      await expect(main.getByRole("heading", { name: title, exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      })).toBeLessThanOrEqual(1);
    });
  }
});
