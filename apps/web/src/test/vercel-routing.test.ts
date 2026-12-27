/// <reference types="node" />

import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import vercel from "../../../../vercel.json";

// Reuse the Vercel route parser bundled with our pinned Next.js dependency
// in the docs workspace. A raw RegExp accepts several sources that Vercel's
// path-to-regexp grammar rejects before deployment, e.g. /a/(?:b|c)/?.
const docsRequire = createRequire(resolve(process.cwd(), "../fumadocs/package.json"));
const { sourceToRegex } = docsRequire("next/dist/compiled/@vercel/routing-utils") as {
  sourceToRegex(source: string): { src: string };
};

function compileSource(source: string) {
  return new RegExp(sourceToRegex(source).src);
}

it("compiles every Vercel route source using the deployment parser", () => {
  for (const [section, entries] of [
    ["headers", vercel.headers],
    ["rewrites", vercel.rewrites],
    ["services.web.rewrites", vercel.services.web.rewrites],
  ] as const) {
    entries.forEach(({ source }, index) => {
      expect(() => compileSource(source), `${section}[${index}]: ${source}`).not.toThrow();
    });
  }
});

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
      destination === "/index.html" && compileSource(source).test(path),
  );
}

it("allows hard refreshes on every app route, with or without a trailing slash", () => {
  const paths = Object.values(routes).flatMap((source) => {
    const id = source.match(/createFileRoute\(["']([^"']+)["']\)/)?.[1];
    if (!id || id === "/" || id === "/_auth") return [];
    return [id.replace(/^\/_auth/, "").replace(/_(?=\/)/g, "").replace(/\/$/, "").replace(/\$\w+/g, "example.id")];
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

// An OAuth continuation is sensitive browser state, not a generic shell.
it("permits direct identity routes only with no-store and no-referrer headers", () => {
  for (const path of ["/identity/login", "/identity/consent", "/identity/login/", "/identity/consent/"]) {
    expect(servesShell(path)).toBe(true);
    const policy = vercel.headers.find((entry) => entry.source.startsWith("/identity/") && compileSource(entry.source).test(path));
    expect(policy?.headers).toEqual(expect.arrayContaining([
      { key: "Cache-Control", value: "private, no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "X-Frame-Options", value: "DENY" },
    ]));
    expect(policy?.headers.find((header) => header.key === "Content-Security-Policy")?.value).toContain("frame-ancestors 'none'");
    // Even unexpected invite query keys must not remove anti-framing.
    expect(policy && !("missing" in policy) && !("has" in policy)).toBe(true);
  }
  for (const path of ["/identity", "/identity/", "/identity/not-a-page", "/identity/login/extra", "/identity/consentx", "/identity/logins", "/identity/login//"]) {
    expect(servesShell(path)).toBe(false);
    expect(vercel.headers.some(entry => entry.source.startsWith("/identity/") && compileSource(entry.source).test(path))).toBe(false);
  }
  expect(servesShell("/api/auth/.well-known/openid-configuration")).toBe(false);
  expect(servesShell("/.well-known/oauth-authorization-server/api/auth")).toBe(false);
  const metadataRewrite = vercel.rewrites.find((entry) => compileSource(entry.source).test("/.well-known/oauth-authorization-server/api/auth"));
  expect(metadataRewrite?.destination).toEqual({ service: "server" });
});

it("contains WASM execution in the secure Messages document and never permits JavaScript eval", () => {
  const csp = (path: string) => vercel.headers
    .filter(rule => compileSource(rule.source).test(path))
    .flatMap(rule => rule.headers.filter(header => header.key === "Content-Security-Policy").map(header => header.value));
  for (const path of ["/secure-messages", "/secure-messages/", "/settings/encryption", "/settings/encryption/"]) {
    const policies = csp(path);
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policies[0]).not.toContain("'unsafe-eval'");
    expect(policies[0]).toContain("frame-ancestors 'none'");
    const rule = vercel.headers.find(entry => compileSource(entry.source).test(path) && entry.headers.some(header => header.key === "Content-Security-Policy"));
    expect(rule?.headers).toEqual(expect.arrayContaining([
      { key: "Cache-Control", value: "no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "X-Frame-Options", value: "DENY" },
    ]));
  }
  for (const path of ["/", "/index.html", "/home", "/messages", "/messages/fixture", "/settings", "/profile/fixture", "/login", "/identity/login", "/secure-messages/fixture", "/secure-messages-example", "/settings/encryption/child", "/settings/encryption-example"]) {
    expect(csp(path).some(policy => policy.includes("wasm-unsafe-eval") || policy.includes("'unsafe-eval'")), path).toBe(false);
  }
});

it("serves the root worker as a non-cacheable same-origin executable, not an SPA document", () => {
  const rules = vercel.headers.filter(entry => compileSource(entry.source).test("/sw.js"));
  expect(rules.flatMap(entry => entry.headers)).toEqual(expect.arrayContaining([
    { key: "Cache-Control", value: "no-store, must-revalidate" },
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  ]));
  expect(servesShell("/sw.js")).toBe(false);
  for (const other of ["/swXjs", "/assets/sw.js", "/sw.js/extra"]) {
    expect(vercel.headers.filter(entry => compileSource(entry.source).test(other)).flatMap(entry => entry.headers).some(header => header.key === "Cross-Origin-Resource-Policy"), other).toBe(false);
  }
  expect(rules.some(rule => rule.headers.some(header => header.key === "Content-Security-Policy" && header.value.includes("wasm-unsafe-eval")))).toBe(false);
});
