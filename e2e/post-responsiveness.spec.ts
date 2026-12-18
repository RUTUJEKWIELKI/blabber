import { expect, test, type Request } from "@playwright/test";

import { postCard, register, uniqueText, uniqueUser } from "./helpers";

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
  const write = Promise.withResolvers<void>();
  await page.route("**/trpc/**", async route => {
    const request = route.request();
    if (feedRead(request)) await read.promise;
    if (request.method() === "POST" && request.url().includes("post.toggleLike")) await write.promise;
    await route.continue();
  });

  try {
    await Promise.all([page.waitForRequest(feedRead), submit.click()]);
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue("");
    const card = postCard(page, text);
    await expect(card).toHaveCount(0); // No speculative insertion into a ranked feed.
    read.resolve();
    await expect(card).toBeVisible();

    read = Promise.withResolvers<void>();
    const like = card.getByRole("button", { name: /^(?:Like|Unlike) post by / });
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect(like).toBeDisabled();
    write.resolve();
    await expect(like).toBeEnabled();
    await expect(like).toHaveAttribute("aria-pressed", "true");
  } finally {
    write.resolve();
    read.resolve();
  }
});
