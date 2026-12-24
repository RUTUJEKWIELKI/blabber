import { expect, test, type Page, type Request } from "@playwright/test";

import { closeAccounts, messageRow, newAccount, openDm, postCard, register, uniqueText, uniqueUser } from "./helpers";

test.use({ serviceWorkers: "block" });

function feedRead(request: Request) {
  return request.method() === "GET" && /\bpost\.list\b/.test(new URL(request.url()).pathname);
}

test("posting and liking finish on acknowledgement without waiting for feed reads", async ({ page }) => {
  await register(page, uniqueUser("response"));
  const text = uniqueText("Confirmed post");
  const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
  const submit = page.locator("form").filter({ has: editor }).getByRole("button", { name: "Post", exact: true });
  await editor.fill(text);

  // Hold real requests, not a timer: slow CI and fast machines must see the
  // same states. Keep the two writes independent from their follow-up reads.
  let read = Promise.withResolvers<void>();
  const publish = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  await page.route("**/trpc/**", async route => {
    const request = route.request();
    if (feedRead(request)) await read.promise;
    if (request.method() === "POST" && request.url().includes("post.create")) await publish.promise;
    if (request.method() === "POST" && request.url().includes("post.toggleLike")) await write.promise;
    await route.continue();
  });

  try {
    await armFrameProbe(page, "post");
    await submit.click();
    await expect(page.getByRole("button", { name: "Posting...", exact: true })).toBeVisible();
    await reportFrame(page, "post");
    const feedReadAfter = page.waitForRequest(feedRead);
    publish.resolve();
    await feedReadAfter;
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue("");
    const card = postCard(page, text);
    await expect(page.getByRole("link", { name: "Open post", exact: true })).toHaveAttribute("href", /^\/posts\/[^/]+$/);
    await expect(card).toHaveCount(0); // No speculative insertion into a ranked feed.
    read.resolve();
    await expect(card).toBeVisible();

    read = Promise.withResolvers<void>();
    const like = card.getByRole("button", { name: /^(?:Like|Unlike) post by / });
    await armFrameProbe(page, "like");
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect(like).toBeDisabled();
    await reportFrame(page, "like");
    write.resolve();
    await expect(like).toBeEnabled();
    await expect(like).toHaveAttribute("aria-pressed", "true");
  } finally {
    publish.resolve();
    write.resolve();
    read.resolve();
  }
});

// Measure DOM commit + a subsequent animation frame from a real click/key,
// while the outbound write is held. Excludes Playwright locator/scheduling
// overhead; not a hard real-time threshold or a field Web Vital.
type Operation = "post" | "like" | "message";
async function armFrameProbe(page: Page, operation: Operation) {
  await page.evaluate(op => {
    const w = window as Window & { interactionFrameMs?: number };
    delete w.interactionFrameMs;
    document.addEventListener(op === "message" ? "keydown" : "click", () => {
      const start = performance.now();
      const check = () => {
        const ready = op === "like" ? document.querySelector('[data-post-actions] button[aria-pressed="true"][aria-label^="Unlike post by"]')
          : op === "message" ? Array.from(document.querySelectorAll('[data-chat-message] [role="status"]')).find(el => /sending/i.test(el.textContent || ""))
          : Array.from(document.querySelectorAll('form button[type="submit"]:disabled')).find(el => /posting/i.test(el.textContent || ""));
        if (ready) requestAnimationFrame(() => { w.interactionFrameMs = performance.now() - start; });
        else if (performance.now() - start < 6000) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, { once: true, capture: true });
  }, operation);
}

async function reportFrame(page: Page, operation: Operation) {
  const ms = () => page.evaluate(() => (window as Window & { interactionFrameMs?: number }).interactionFrameMs);
  await expect.poll(ms).toBeGreaterThan(0);
  await test.info().attach(operation + "-input-to-frame-ms", { body: String(await ms()), contentType: "text/plain" });
}

test("plain text messages become pending and clear the editor before the actual send completes", async ({ browser }) => {
  const alice = await newAccount(browser, "quickdm"), bob = await newAccount(browser, "peer");
  const release = Promise.withResolvers<void>();
  try {
    await openDm(alice.page, bob.user.username);
    const editor = alice.page.getByRole("textbox", { name: "Write a message…", exact: true });
    const text = uniqueText("Pending message");
    await editor.fill(text);
    await alice.page.route("**/trpc/**", async route => {
      if (route.request().method() === "POST" && route.request().url().includes("chat.sendMessage")) await release.promise;
      await route.continue();
    });
    await armFrameProbe(alice.page, "message");
    await editor.press("Enter");
    await expect(editor).toHaveValue("");
    await expect(messageRow(alice.page, text)).toContainText(/sending/i);
    await reportFrame(alice.page, "message");
    release.resolve();
    await expect(messageRow(alice.page, text)).toContainText(/sent|delivered|read/i);
    await alice.page.reload();
    await expect(messageRow(alice.page, text)).toHaveCount(1);
  } finally {
    release.resolve();
    await closeAccounts(alice, bob);
  }
});
