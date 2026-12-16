import { test } from "@playwright/test";

import { closeAccounts, gotoProfile, newAccount, publishPost, reportPost, uniqueText } from "./helpers";

// Unlike the full moderation scenario, this does not need an administrator.
test("a second account can report a published post", { tag: "@p0-report" }, async ({ browser }) => {
  const author = await newAccount(browser, "writer");
  const reader = await newAccount(browser, "reader");
  try {
    const text = uniqueText("Reportable post");
    await publishPost(author.page, text);
    await gotoProfile(reader.page, author.user.username);
    await reportPost(reader.page, text, uniqueText("Synthetic report"));
  } finally {
    await closeAccounts(author, reader);
  }
});
