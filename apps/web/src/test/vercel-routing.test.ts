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

// An OAuth continuation is sensitive browser state, not a generic shell.
it("permits direct identity routes only with no-store and no-referrer headers", () => {
  for (const path of ["/identity/login", "/identity/consent"]) {
    expect(servesShell(path)).toBe(true);
    const policy = vercel.headers.find((entry) => entry.source.startsWith("/identity/") && new RegExp(`^${entry.source}$`).test(path));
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
  expect(servesShell("/identity/not-a-page")).toBe(false);
  expect(servesShell("/api/auth/.well-known/openid-configuration")).toBe(false);
  expect(servesShell("/.well-known/oauth-authorization-server/api/auth")).toBe(false);
  const metadataRewrite = vercel.rewrites.find((entry) => new RegExp(`^${entry.source}$`).test("/.well-known/oauth-authorization-server/api/auth"));
  expect(metadataRewrite?.destination).toEqual({ service: "server" });
});
