// Run inside the networkless reader container via node --input-type=module.
import { chromium } from "playwright-core";
import { render } from "./worker.mjs";
import assert from "node:assert/strict";
import { networkInterfaces } from "node:os";

assert.ok(Object.values(networkInterfaces()).flat().every(address => address.internal));
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium",
  chromiumSandbox: true, args: ["--disable-setuid-sandbox", "--disable-gpu"] });
try {
  const url = "https://example.org/";
  const image = await render(browser, {
    url,
    html: '<link rel="stylesheet" href="/test.css"><body><script src="/test.js"></script>',
    assets: [
      { href: url + "test.css", kind: "stylesheet", data: Buffer.from("body { color: red }").toString("base64") },
      { href: url + "test.js", kind: "script", data: Buffer.from("document.body.innerText='ok'").toString("base64") },
    ],
  });
  const page = browser.contexts()[0].pages()[0];
  assert.equal(await page.locator("body").innerText(), "ok");
  assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).color), "rgb(255, 0, 0)");
  assert.equal(await page.evaluate(() => fetch("/test.js").then(() => true, () => false)), false);
  assert.ok(image.length > 1000);
  console.log("CSS, JS, isolated network and JPEG passed");
} finally {
  await browser.close();
}
