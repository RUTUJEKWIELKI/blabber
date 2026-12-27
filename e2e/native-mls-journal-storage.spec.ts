import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "@playwright/test";

// Tests the actual storage module using browser WebCrypto, IndexedDB and a
// disposable origin, not fake-indexeddb or the production application.
test("V3 journal migrates one generation, commits bounded rows and fails closed on write failure", async ({ page }) => {
  const origin = "http://127.0.0.1:34731";
  const actualModule = (file: string) => stripTypeScriptTypes(
    readFileSync(new URL(`../apps/web/src/lib/e2ee/${file}`, import.meta.url), "utf8"),
  );
  // The actual journal now imports the shared safe vault-opening helper.
  // Serve both production modules with JavaScript MIME on this fixture-only
  // origin; type stripping does not rewrite extensionless import specifiers.
  const modules = new Map([
    ["/journal.mjs", actualModule("native-dm-journal.ts")],
    ["/native-storage-open", actualModule("native-storage-open.ts")],
    ["/fixture.mjs", readFileSync(new URL("./fixtures/native-mls-journal-check.mjs", import.meta.url), "utf8")],
  ]);
  await page.route(origin + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    const body = modules.get(path);
    if (body !== undefined) return route.fulfill({ contentType: "text/javascript", body });
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Local journal test</title>" });
    return route.fulfill({ status: 404, contentType: "text/plain", body: "Unknown fixture asset" });
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const path = "/fixture.mjs";
    return (await import(path)).verify();
  });
  expect(result).toEqual({ retained: 500, committed: 510, pageReads: 50, writesPerReceived: 1 });
});
