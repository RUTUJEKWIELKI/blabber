import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { chromium } from "playwright-core";

const socket = "/run/reader/render.sock";
const policy = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'", "img-src data:", "font-src data:",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  "sandbox allow-scripts allow-same-origin",
].join("; ");

export async function render(browser, { url, html, assets }) {
  const page = await browser.newPage({
    serviceWorkers: "block", acceptDownloads: false,
    viewport: { width: 1100, height: 900 },
  });
  const files = new Map(assets.map(file => [file.href, file]));
  let initial = true;
  await page.context().route("**/*", async route => {
    const req = route.request();
    if (initial && req.url() === url && req.resourceType() === "document") {
      initial = false;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: html,
        headers: { "Content-Security-Policy": policy, "Referrer-Policy": "no-referrer" } });
    }
    const file = files.get(req.url());
    if (!file || req.method() !== "GET" || req.resourceType() !== file.kind) return route.abort();
    return route.fulfill({ contentType: file.kind === "script" ? "text/javascript" : "text/css",
      body: Buffer.from(file.data, "base64") });
  });
  await page.goto(url, { waitUntil: "load", timeout: 3500 });
  await page.waitForTimeout(350);
  return page.screenshot({ type: "jpeg", quality: 81, timeout: 1500 });
}

if (import.meta.main) {
  rmSync(socket, { force: true });
  process.umask(0o077);
  let busy = false;
  createServer(async (req, res) => {
    if (busy || req.method !== "POST") return res.writeHead(503).end();
    busy = true;
    // Docker restarts the isolated worker if Chromium hangs, including on close.
    const watchdog = setTimeout(() => process.exit(1), 8000);
    let browser;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 12_000_000) throw Error();
        chunks.push(chunk);
      }
      const job = JSON.parse(Buffer.concat(chunks).toString());
      browser = await chromium.launch({ executablePath: "/usr/bin/chromium",
        chromiumSandbox: true, args: ["--disable-setuid-sandbox", "--disable-gpu"] });
      const jpeg = await render(browser, job);
      res.writeHead(200, { "Content-Type": "image/jpeg" }).end(jpeg);
    } catch {
      console.warn("Reader render failed. Check Chromium sandbox and resource limits.");
      res.writeHead(500).end();
    } finally {
      await browser?.close();
      clearTimeout(watchdog);
      busy = false;
    }
  }).listen(socket);
}
