#!/usr/bin/env node
/**
 * Hardcoded-text audit for i18n.
 *
 * Scans the web app, UI package and server sources (plus the static
 * HTML entry points) for natural-language string literals and JSX text
 * that bypass the dictionaries. Dictionaries themselves, tests and the
 * generated route tree are excluded. Anything user-visible must go
 * through `translate`/`useI18n` (web) or `translateServer` (server);
 * see docs/i18n.md.
 *
 * Exit code 0 = clean outside the documented allowlist below.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ROOTS = ["apps/web/src", "packages/ui/src", "apps/server/src"];

/**
 * Exact string values that are not user copy, with the reason each is
 * allowed. Keep this list short and justified.
 */
const ALLOWLIST = new Map([
  // API enum values sent to / stored by the backend; only their labels
  // are translated (see docs/i18n.md).
  ["Hate speech", "report-reason enum value"],
  ["Prefer not to say", "gender enum value"],
  // HTML / framework directives and attributes.
  ["noreferrer noopener", "rel attribute"],
  ["use client", "React directive"],
  ["use strict", "JS directive in embed.js source"],
  ["light dark", "color-scheme value"],
  ["Segoe UI", "font family name in embed CSS"],
  // Developer-facing only, never rendered.
  ["Root element not found", "thrown when #app is missing (developer error)"],
  ["Authentication Error:", "server log line"],
  ["db health timeout", "internal error, mapped to health status enum"],
  ["Server running on port 3000", "server log line"],
]);

// Tailwind utility classes and other technical multi-word values.
const TECHNICAL =
  /(^|\s)(cn-|hidden|block|flex|grid|sr-only|absolute|relative|truncate|toaster|group)(\s|$)|[-:[\]/]|\b(px|py|text|bg|border|rounded|font|items|justify|gap|size|inset|overflow|whitespace|max-w|min-h|w-full|leading|tracking|shadow|opacity|translate|scale|rotate|transition|duration|ease|dark|hover|focus-visible|data)-/;

function isSkipped(path) {
  return (
    path.includes(".test.") ||
    path.includes("/lib/i18n/") ||
    path.endsWith("apps/server/src/i18n.ts") ||
    path.includes("routeTree.gen")
  );
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.tsx?$/.test(entry)) yield path;
  }
}

const findings = [];

for (const dir of ROOTS) {
  for (const file of walk(join(root, dir))) {
    const rel = relative(root, file);
    if (isSkipped(rel)) continue;
    const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    source.split("\n").forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
      const code = line.replace(/\/\/.*$/, "");
      // Natural-language string literals (two or more words).
      for (const match of code.matchAll(/"([^"\\]{3,})"|`([^`\\]{3,})`/g)) {
        const value = match[1] ?? match[2] ?? "";
        if (!/[A-Za-zÀ-ž]{2,} [A-Za-zÀ-ž]{2,}/.test(value)) continue;
        if (value.includes("<") || value.includes("${") || value.includes("://")) continue;
        if (/=>|\(\)|;|\{|\}|=/.test(value)) continue; // code fragments from quote pairing
        if (ALLOWLIST.has(value) || TECHNICAL.test(value)) continue;
        findings.push(`${rel}:${index + 1}: string ${JSON.stringify(value)}`);
      }
      // JSX text nodes: >Some words<
      for (const match of code.matchAll(/>\s*([A-ZÀ-Ž][^<{]{2,}?)\s*</g)) {
        const value = (match[1] ?? "").trim();
        if (!/[A-Za-zÀ-ž]{2,} [A-Za-zÀ-ž]{2,}/.test(value)) continue;
        if (value === "incommon") continue;
        findings.push(`${rel}:${index + 1}: JSX text ${JSON.stringify(value)}`);
      }
    });
  }
}

// Static HTML: offline page must carry all six languages; index.html
// meta is the English default that the runtime provider localizes.
const offline = readFileSync(join(root, "apps/web/public/offline.html"), "utf8");
for (const language of ["pl", "en", "de", "es", "fr", "uk"]) {
  if (!offline.includes(`"${language}"`)) {
    findings.push(`apps/web/public/offline.html: missing ${language} messages`);
  }
}

if (findings.length > 0) {
  console.error(`check-i18n: ${findings.length} hardcoded string(s) outside the allowlist:`);
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log("check-i18n: clean (0 hardcoded strings outside the allowlist)");
