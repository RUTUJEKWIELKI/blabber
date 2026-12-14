#!/usr/bin/env node
/**
 * Optional Lighthouse run against a locally served production build.
 *
 *   pnpm --filter web build
 *   pnpm --filter web exec vite preview --port 4173   (separate shell)
 *   node scripts/lighthouse.mjs [url]                  (default http://localhost:4173/)
 *
 * Requires the `lighthouse` CLI (pnpm dlx lighthouse) and a Chrome/
 * Chromium binary. Writes JSON + HTML reports to
 * lighthouse-report/ (gitignored by convention — do not commit).
 * No scores are asserted here; record real numbers in
 * docs/performance.md after a run, never estimate them.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const url = process.argv[2] ?? "http://localhost:4173/";
mkdirSync("lighthouse-report", { recursive: true });

const result = spawnSync(
  "pnpm",
  [
    "dlx",
    "lighthouse",
    url,
    "--output=json",
    "--output=html",
    "--output-path=lighthouse-report/report",
    "--chrome-flags=--headless=new --no-sandbox",
    "--only-categories=performance,accessibility,best-practices,seo",
  ],
  { stdio: "inherit" },
);

if (result.error) {
  console.error("Could not launch lighthouse via pnpm dlx:", result.error.message);
  process.exit(2);
}
process.exit(result.status ?? 1);
