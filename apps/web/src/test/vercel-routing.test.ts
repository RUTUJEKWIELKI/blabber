import { expect, it } from "vitest";
import vercel from "../../../../vercel.json";

// Keep the web service's explicit SPA allowlist in sync with TanStack.
// Anything else (especially a stale JS chunk) must not receive index.html.
const routes = import.meta.glob<string>(["../routes/**/*.tsx", "!../routes/**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

function servesShell(path: string) {
  return vercel.services.web.rewrites.some(
    ({ source, destination }) =>
      destination === "/index.html" && new RegExp(`^${source}$`).test(path),
  );
}

it("allows hard refreshes on every app route, with or without a trailing slash", () => {
  const paths = Object.values(routes).flatMap((source) => {
    const id = source.match(/createFileRoute\(["']([^"']+)["']\)/)?.[1];
    if (!id || id === "/" || id === "/_auth") return [];
    return [id.replace(/^\/_auth/, "").replace(/\/$/, "").replace(/\$\w+/g, "example.id")];
  });
  expect(paths).toContain("/developers");
  for (const path of paths) {
    expect(servesShell(path), path).toBe(true);
    expect(servesShell(`${path}/`), path).toBe(true);
  }
});

it("does not turn static files, API paths or missing pages into successful HTML responses", () => {
  for (const path of [
    "/assets/missing.js", "/sw.js", "/favicon.svg", "/manifest.webmanifest",
    "/api", "/api/bots/v1", "/trpc", "/docs", "/docs.md", "/_next/static/file.js", "/not-a-page",
  ]) {
    expect(servesShell(path), path).toBe(false);
  }
});
