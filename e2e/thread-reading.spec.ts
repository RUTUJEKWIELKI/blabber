import { expect, test } from "@playwright/test";

import { closeAccounts, newAccount, openDm, sendChat, uniqueText } from "./helpers";

test("An incoming DM preserves the reader's place until they jump to the latest message", async ({ browser }) => {
  const author = await newAccount(browser, "wra");
  const reader = await newAccount(browser, "wrr");
  try {
    await reader.page.setViewportSize({ width: 390, height: 740 });
    await openDm(author.page, reader.user.username);
    // One long message provides scrollable history without a burst of writes.
    const history = ("The notes from our walk are ready to read. ".repeat(35)).trim();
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

    const settings = reader.page.getByRole("button", { name: "Conversation settings", exact: true });
    await settings.click();
    await expect(thread).toHaveCount(0);
    const duringSettings = uniqueText("Fresh while conversation settings are open");
    await sendChat(author.page, duringSettings, "enter");
    await settings.click();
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
