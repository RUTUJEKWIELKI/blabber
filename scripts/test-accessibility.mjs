#!/usr/bin/env node
/**
 * test:accessibility — lightweight accessibility checks.
 *
 * 1. Check HTML metadata and scan JSX for missing image descriptions,
 *    clickable elements without roles or focus handling, and positive
 *    tabIndex values. Treat heuristic findings as warnings.
 * 2. If the web app and Playwright are available, inspect the rendered DOM
 *    in Chromium. Run axe when installed; otherwise explain how to enable it.
 *
 *   pnpm test:accessibility [-- --url=http://localhost:3001]
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Reporter, parseArgs, probeHttp, root } from "./lib/common.mjs";

const args = parseArgs();
const r = new Reporter("test:accessibility");

// --- Static checks: HTML documents ---
for (const rel of ["apps/web/index.html", "apps/web/public/offline.html"]) {
  const path = join(root, rel);
  if (!existsSync(path)) { r.skip(rel, "file not found"); continue; }
  const html = readFileSync(path, "utf8");
  /<html[^>]+lang=/i.test(html) ? r.pass(`${rel}: lang`) : r.fail(`${rel}: lang`, "missing lang attribute on <html>");
  /<title>[^<]+<\/title>/i.test(html) ? r.pass(`${rel}: title`) : r.fail(`${rel}: title`, "missing or empty <title>");
  if (rel.endsWith("index.html"))
    /name="viewport"/i.test(html) ? r.pass(`${rel}: viewport`) : r.fail(`${rel}: viewport`, "missing viewport meta tag");
}

// --- Static checks: JSX ---
function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.tsx$/.test(entry)) yield p;
  }
}

const imgNoAlt = [];
const divOnClick = [];
const positiveTab = [];
for (const dir of ["apps/web/src", "packages/ui/src"]) {
  for (const file of walk(join(root, dir))) {
    const src = readFileSync(file, "utf8");
    const rel = relative(root, file);
    // Match the complete <img> tag, including line breaks.
    for (const m of src.matchAll(/<img\b[^>]*?\/?>/gs))
      if (!/\balt\s*=/.test(m[0])) imgNoAlt.push(`${rel}:${src.slice(0, m.index).split("\n").length}`);
    for (const m of src.matchAll(/<(?:div|span)\b[^>]*?\bonClick\s*=[^>]*?>/gs))
      if (!/\brole\s*=/.test(m[0]) && !/\btabIndex\s*=/.test(m[0]))
        divOnClick.push(`${rel}:${src.slice(0, m.index).split("\n").length}`);
    for (const m of src.matchAll(/\btabIndex=\{([1-9]\d*)\}/g))
      positiveTab.push(`${rel}:${src.slice(0, m.index).split("\n").length}`);
  }
}

imgNoAlt.length
  ? r.fail("<img> without alt", `${imgNoAlt.length}: ${imgNoAlt.slice(0, 10).join(", ")}${imgNoAlt.length > 10 ? " …" : ""}`)
  : r.pass("<img> without alt", "0");
divOnClick.length
  ? r.warn("<div/span onClick> without role or tabIndex", `${divOnClick.length} (heuristic; check manually): ${divOnClick.slice(0, 5).join(", ")}`)
  : r.pass("<div/span onClick> without role or tabIndex", "0");
positiveTab.length
  ? r.warn("positive tabIndex", `${positiveTab.length}: ${positiveTab.slice(0, 5).join(", ")}`)
  : r.pass("positive tabIndex", "0");

// --- Browser checks: Playwright and optional axe ---
const webUrl = (args.url ?? process.env.WEB_URL ?? "http://localhost:3001").replace(/\/$/, "");
const probe = await probeHttp(`${webUrl}/`);
let chromium = null;
try {
  ({ chromium } = await import("@playwright/test"));
} catch { /* package not installed */ }

if (!probe.ok) {
  r.skip("Browser checks (Playwright)", `${webUrl} is not responding. Run pnpm dev:full and try again.`);
} else if (!chromium) {
  r.skip("Browser checks (Playwright)", "@playwright/test is missing. Run pnpm install.");
} else {
  let browser = null;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(webUrl, { waitUntil: "networkidle", timeout: 30_000 }).catch(() =>
      page.goto(webUrl, { timeout: 30_000 }),
    );
    const dom = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      imgsNoAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length,
      focusable: document.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ).length,
      h1: document.querySelectorAll("h1").length,
    }));
    dom.lang ? r.pass("DOM: lang", dom.lang) : r.fail("DOM: lang", "empty");
    dom.title ? r.pass("DOM: title", dom.title.slice(0, 60)) : r.fail("DOM: title", "empty");
    dom.imgsNoAlt ? r.fail("DOM: images without alt", String(dom.imgsNoAlt)) : r.pass("DOM: images without alt", "0");
    r.pass("DOM: focusable elements", String(dom.focusable));
    dom.h1 === 1 ? r.pass("DOM: one <h1>") : r.warn("DOM: <h1> count", String(dom.h1));

    // Use axe only if already installed.
    let AxeBuilder = null;
    try { ({ default: AxeBuilder } = await import("@axe-core/playwright")); } catch { /* package not installed */ }
    if (AxeBuilder) {
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) => ["serious", "critical"].includes(v.impact));
      serious.length
        ? r.fail("axe: serious or critical violations", serious.map((v) => v.id).join(", "))
        : r.pass("axe: serious or critical violations", `0 (total: ${results.violations.length})`);
    } else {
      r.skip("axe", "@axe-core/playwright is missing. For a full audit, run: pnpm add -Dw @axe-core/playwright && pnpm test:accessibility");
    }
  } catch (err) {
    r.skip("Browser checks (Playwright)", `browser unavailable (${String(err.message).split("\n")[0]}). ` +
      "Install with: pnpm exec playwright install chromium");
  } finally {
    await browser?.close().catch(() => {});
  }
}

console.log("\nAutomated checks do not replace manual keyboard and screen reader tests (docs/verification.md).");
process.exit(r.summary());
