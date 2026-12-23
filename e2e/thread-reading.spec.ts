import { expect, test } from "@playwright/test";

import { closeAccounts, conversationAction, messageMenuAction, messageRow, newAccount, openDm, register, sendChat, uniqueText } from "./helpers";

test("An incoming DM preserves the reader's place until they jump to the latest message", async ({ browser }) => {
  const author = await newAccount(browser, "wra");
  const reader = await newAccount(browser, "wrr");
  try {
    await reader.page.setViewportSize({ width: 390, height: 740 });
    await openDm(author.page, reader.user.username);
    // One long message provides scrollable history without a burst of writes.
    // ~3.5k chars (under the 4000 composer/server cap): repeat(35) gave
    // only ~76px of overflow at 390x740 in CI, below the >200 assertion.
    const history = ("The notes from our walk are ready to read. ".repeat(80)).trim();
    await sendChat(author.page, history, "enter");
    await reader.page.goto(author.page.url());
    const thread = reader.page.getByRole("region", { name: "Messages", exact: true });
    const first = thread.getByText(history, { exact: true });
    await expect(first).toBeAttached();
    const distanceToEnd = () => thread.evaluate((node) =>
      Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop));
    await expect.poll(() => thread.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
    await expect.poll(distanceToEnd).toBeLessThanOrEqual(4);

    await thread.evaluate((node) => { node.scrollTop = 40; });
    const jump = reader.page.getByRole("button", { name: "Jump to latest message", exact: true });
    await expect(jump).toBeVisible();
    const bookmark = await first.evaluate((node) => node.getBoundingClientRect().top);
    const incoming = uniqueText("Fresh from the other account");
    await sendChat(author.page, incoming, "enter");
    const newest = thread.getByText(incoming, { exact: true });
    await expect(newest).toBeAttached();
    await expect(newest).not.toBeInViewport();
    await expect.poll(() => first.evaluate((node, y) => Math.abs(node.getBoundingClientRect().top - y), bookmark))
      .toBeLessThanOrEqual(2);

    await conversationAction(reader.page, "Conversation settings");
    await expect(thread).toHaveCount(0);
    const duringSettings = uniqueText("Fresh while conversation settings are open");
    await sendChat(author.page, duringSettings, "enter");
    await conversationAction(reader.page, "Conversation settings");
    const actualLatest = thread.getByText(duringSettings, { exact: true });
    await expect(actualLatest).toBeAttached();
    await expect(actualLatest).not.toBeInViewport();
    await expect.poll(() => first.evaluate((node, y) => Math.abs(node.getBoundingClientRect().top - y), bookmark))
      .toBeLessThanOrEqual(2);

    await jump.click();
    await expect(actualLatest).toBeInViewport();
    await expect.poll(distanceToEnd).toBeLessThanOrEqual(4);
    await expect(thread).toBeFocused();
    await expect(jump).toHaveCount(0);
  } finally {
    await closeAccounts(author, reader);
  }
});

test("A phone keeps the message composer next to navigation when viewport height changes", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  const peer = await newAccount(browser, "layoutpeer");
  try {
    await openDm(page, peer.user.username);
    // A real site-wide notice lives above the shell. Stub just this read,
    // preserving any other procedures sharing the tRPC batch and the two
    // real users/conversation created above. No global admin mutation.
    const procedure = "admin.listActiveAnnouncements";
    const notice = { id: "fixture-notice", title: "Community update", body: "A notice above the thread should not push the editor below the screen.", level: "info" };
    // Inject only at this page's fetch boundary. This also sees requests
    // routed through a service worker, unlike browser-level route interception
    // which can miss the announcement fetch in WebKit. All unrelated batch
    // results still come from the real API, including conversation access.
    await page.addInitScript(({ procedure, notice }) => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(raw, window.location.href);
        const slot = url.pathname.startsWith("/trpc/")
          ? decodeURIComponent(url.pathname.slice(6)).split(",").indexOf(procedure) : -1;
        const response = await originalFetch(input, init);
        if (slot < 0 || !response.ok) return response;
        const entry = { result: { data: [notice] } };
        const payload = url.searchParams.has("batch") ? await response.json() : entry;
        if (Array.isArray(payload)) payload[slot] = entry;
        return new Response(JSON.stringify(payload), { status: response.status, headers: { "content-type": "application/json" } });
      };
    }, { procedure, notice });
    await page.reload();
    await expect(page.locator("[data-site-announcements]").getByText(notice.title)).toBeVisible();
    const composer = page.locator(".room-thread-composer");
    const editor = composer.getByRole("textbox", { name: "Write a message…", exact: true });
    const text = uniqueText("An unsent draft");
    await expect(editor).toBeEditable();
    await editor.fill(text);
    const send = composer.getByRole("button", { name: "Send", exact: true });

    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 500 }]) {
      await test.step(`The composer fits at ${viewport.width}×${viewport.height}`, async () => {
        await page.setViewportSize(viewport);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
        await expect(editor).toBeFocused();
        await expect(editor).toHaveValue(text);
        await expect(editor).toBeInViewport({ ratio: 0.99 });
        await expect(send).toBeInViewport({ ratio: 0.99 });

        await expect(async () => {
          const gap = await composer.evaluate((node) => {
            const navigation = document.querySelector(".social-navigation")!;
            return navigation.getBoundingClientRect().top - node.getBoundingClientRect().bottom;
          });
          expect(gap, "The composer must sit above bottom navigation (allow 1px of rounding)").toBeGreaterThanOrEqual(-1);
          expect(gap, "Avoid a large gap between the composer and bottom navigation").toBeLessThanOrEqual(12);
        }).toPass({ timeout: 5000 });
        await expect.poll(() => page.evaluate(() => {
          const root = document.documentElement;
          return root.scrollWidth - root.clientWidth;
        })).toBeLessThanOrEqual(1);
      });
    }

    await send.click();
    const row = messageRow(page, text);
    await expect(row).toBeVisible();
    await expect(editor).toHaveValue("");

    // Keep actions reachable beside a short bubble, not on their own row.
    const options = row.getByRole("button", { name: "More options", exact: true });
    const bubble = row.locator(".thread-entry-bubble");
    await expect(options).toBeInViewport();
    const [optionBox, bubbleBox] = await Promise.all([options.boundingBox(), bubble.boundingBox()]);
    // Firefox can report 43.999996 for a computed 44px target.
    expect(optionBox!.width + 0.001).toBeGreaterThanOrEqual(44);
    expect(optionBox!.height + 0.001).toBeGreaterThanOrEqual(44);
    expect(optionBox!.y).toBeLessThan(bubbleBox!.y + bubbleBox!.height);
    expect(bubbleBox!.y).toBeLessThan(optionBox!.y + optionBox!.height);

    // Mobile hides shortcuts, but all actions stay available without gestures.
    await expect(row.getByRole("button", { name: "React", exact: true })).toBeHidden();
    await expect(row.getByRole("button", { name: "Reply", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Search in conversation", exact: true })).toBeHidden();
    await conversationAction(page, "Search in conversation");
    await expect(page.getByRole("textbox", { name: "Search in conversation", exact: true })).toBeFocused();
    await conversationAction(page, "Search in conversation");

    await messageMenuAction(page, text, "React");
    const reactions = page.getByRole("group", { name: "React", exact: true }).first();
    await expect(reactions.getByRole("button", { name: "React with ❤️", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reactions).toBeHidden();
    await expect(row.getByRole("button", { name: "More options", exact: true })).toBeFocused();
    await messageMenuAction(page, text, "Reply");
    await expect(composer.getByText(/^Replying to/)).toBeVisible();
  } finally {
    await closeAccounts(peer);
  }
});
