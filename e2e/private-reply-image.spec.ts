import { expect, test } from "@playwright/test";

import { PNG_1X1, closeAccounts, newAccount, postCard, publishPost, uniqueText } from "./helpers";

test("reply image is revealed only through the current conversation audience", async ({ browser }) => {
  test.skip(process.env.E2E_PRIVATE_REPLY_MEDIA !== "true", "Requires the isolated private reply media fixture key");
  const writer = await newAccount(browser, "host");
  const visitor = await newAccount(browser, "reader");
  try {
    const text = uniqueText("A public question");
    const answer = uniqueText("A reply photo");
    const alt = "A synthetic reply image";
    await publishPost(writer.page, text);
    await postCard(writer.page, text).getByRole("link", { name: `View post by ${writer.user.name}` }).click();
    const original = new URL(writer.page.url());
    const postId = original.pathname.split("/").at(-1);
    expect(postId).toBeTruthy();
    const editor = writer.page.getByRole("textbox", { name: "Write a reply", exact: true });
    const form = writer.page.locator("form").filter({ has: editor });
    await editor.fill(answer);
    await form.getByRole("button", { name: "Add a reply image" }).click();
    await form.locator('input[type="file"]').setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: PNG_1X1 });
    await form.getByLabel("Alt text").fill(alt);
    await form.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(postCard(writer.page, answer)).toBeVisible();

    await visitor.page.goto(original.href);
    const reply = postCard(visitor.page, answer);
    await expect(reply.getByRole("img", { name: alt })).toHaveCount(0);
    await reply.getByRole("button", { name: "Show reply image" }).click();
    const image = reply.getByRole("img", { name: alt });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("src", /^blob:/);
    await expect(image).toHaveJSProperty("naturalWidth", 1);

    const api = new URL("/trpc/social.setPostMeta", process.env.VITE_SERVER_URL || "http://localhost:3000");
    expect(["localhost", "127.0.0.1"]).toContain(api.hostname);
    const response = await writer.page.request.post(api.href, {
      headers: { origin: original.origin },
      data: { postId, visibility: "onlyMe" },
    });
    expect(response.ok()).toBe(true);
    await visitor.page.reload();
    await expect(visitor.page.getByRole("heading", { name: "This post is not available" })).toBeVisible();
    await expect(visitor.page.getByRole("img", { name: alt })).toHaveCount(0);
  } finally {
    await closeAccounts(writer, visitor);
  }
});
