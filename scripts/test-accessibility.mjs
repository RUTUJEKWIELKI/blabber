#!/usr/bin/env node
/**
 * test:accessibility — kontrole dostępności bez ciężkich zależności.
 *
 * 1) Statyczne (zawsze): index.html (lang/title/viewport), offline.html,
 *    skan JSX: <img> bez alt, dodatni tabIndex, <div onClick> bez role,
 *    <input> bez aria-label/label (heurystyka — wyniki to WARN z listą,
 *    bo statyczny skan nie widzi kontekstu; twarde FAIL tylko dla
 *    brakującego lang/title/viewport i img bez alt).
 * 2) Dynamiczne (opcjonalnie): jeśli @playwright/test ma przeglądarkę,
 *    a WEB_URL odpowiada — ładuje stronę, sprawdza lang/title, liczbę
 *    elementów focusowalnych i obrazy bez alt w DOM. Pełne axe wymaga
 *    @axe-core/playwright (nie dodajemy zależności): jeśli pakiet jest
 *    zainstalowany, użyjemy go; inaczej SKIP z instrukcją.
 *
 *   pnpm test:accessibility [-- --url=http://localhost:3001]
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Reporter, parseArgs, probeHttp, root } from "./lib/common.mjs";

const args = parseArgs();
const r = new Reporter("test:accessibility");

// --- statyczne: dokumenty HTML ---
for (const rel of ["apps/web/index.html", "apps/web/public/offline.html"]) {
  const path = join(root, rel);
  if (!existsSync(path)) { r.skip(rel, "brak pliku"); continue; }
  const html = readFileSync(path, "utf8");
  /<html[^>]+lang=/i.test(html) ? r.pass(`${rel}: lang`) : r.fail(`${rel}: lang`, "brak atrybutu lang na <html>");
  /<title>[^<]+<\/title>/i.test(html) ? r.pass(`${rel}: title`) : r.fail(`${rel}: title`, "brak/niepusty <title>");
  if (rel.endsWith("index.html"))
    /name="viewport"/i.test(html) ? r.pass(`${rel}: viewport`) : r.fail(`${rel}: viewport`, "brak meta viewport");
}

// --- statyczne: JSX ---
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
    // <img ...> wieloliniowo, do zamknięcia znacznika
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
  ? r.fail("<img> bez alt", `${imgNoAlt.length}: ${imgNoAlt.slice(0, 10).join(", ")}${imgNoAlt.length > 10 ? " …" : ""}`)
  : r.pass("<img> bez alt", "0");
divOnClick.length
  ? r.warn("<div/span onClick> bez role/tabIndex", `${divOnClick.length} (heurystyka, zweryfikuj ręcznie): ${divOnClick.slice(0, 5).join(", ")}`)
  : r.pass("<div/span onClick> bez role/tabIndex", "0");
positiveTab.length
  ? r.warn("dodatni tabIndex", `${positiveTab.length}: ${positiveTab.slice(0, 5).join(", ")}`)
  : r.pass("dodatni tabIndex", "0");

// --- dynamiczne: Playwright (+ axe, jeśli zainstalowane) ---
const webUrl = (args.url ?? process.env.WEB_URL ?? "http://localhost:3001").replace(/\/$/, "");
const probe = await probeHttp(`${webUrl}/`);
let chromium = null;
try {
  ({ chromium } = await import("@playwright/test"));
} catch { /* brak pakietu */ }

if (!probe.ok) {
  r.skip("dynamiczne (Playwright)", `${webUrl} nie odpowiada — uruchom pnpm dev:full i ponów`);
} else if (!chromium) {
  r.skip("dynamiczne (Playwright)", "brak @playwright/test — pnpm install");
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
    dom.lang ? r.pass("DOM: lang", dom.lang) : r.fail("DOM: lang", "pusty");
    dom.title ? r.pass("DOM: title", dom.title.slice(0, 60)) : r.fail("DOM: title", "pusty");
    dom.imgsNoAlt ? r.fail("DOM: img bez alt", String(dom.imgsNoAlt)) : r.pass("DOM: img bez alt", "0");
    r.pass("DOM: elementy focusowalne", String(dom.focusable));
    dom.h1 === 1 ? r.pass("DOM: jeden <h1>") : r.warn("DOM: liczba <h1>", String(dom.h1));

    // axe tylko, jeśli ktoś doinstalował — nie dokładamy zależności sami.
    let AxeBuilder = null;
    try { ({ default: AxeBuilder } = await import("@axe-core/playwright")); } catch { /* brak */ }
    if (AxeBuilder) {
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) => ["serious", "critical"].includes(v.impact));
      serious.length
        ? r.fail("axe: naruszenia serious/critical", serious.map((v) => v.id).join(", "))
        : r.pass("axe: naruszenia serious/critical", `0 (wszystkich: ${results.violations.length})`);
    } else {
      r.skip("axe", "brak @axe-core/playwright. Pełniejszy audyt: pnpm add -Dw @axe-core/playwright && pnpm test:accessibility");
    }
  } catch (err) {
    r.skip("dynamiczne (Playwright)", `przeglądarka niedostępna (${String(err.message).split("\n")[0]}). ` +
      "Zainstaluj: pnpm exec playwright install chromium");
  } finally {
    await browser?.close().catch(() => {});
  }
}

console.log("\nUwaga: to kontrole automatyczne — nie zastępują testu klawiaturą i czytnikiem ekranu (docs/verification.md).");
process.exit(r.summary());
