import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "@playwright/test";

// Tests the actual storage module using browser WebCrypto, IndexedDB and a
// disposable origin, not fake-indexeddb or the production application.
test("V3 journal migrates one generation, commits bounded rows and fails closed on write failure", async ({ page }) => {
  const origin = "http://127.0.0.1:34731";
  const journal = stripTypeScriptTypes(
    readFileSync(new URL("../apps/web/src/lib/e2ee/native-dm-journal.ts", import.meta.url), "utf8"),
  );
  const fixture = readFileSync(new URL("./fixtures/native-mls-journal-check.mjs", import.meta.url), "utf8");
  await page.route(origin + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/journal.mjs" || path === "/fixture.mjs") {
      return route.fulfill({ contentType: "text/javascript", body: path === "/journal.mjs" ? journal : fixture });
    }
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Local journal test</title>" });
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const path = "/fixture.mjs";
    return (await import(path)).verify();
  });
  expect(result).toEqual({ retained: 500, committed: 510, pageReads: 50, writesPerReceived: 1 });
});
