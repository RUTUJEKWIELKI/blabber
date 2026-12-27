/// <reference types="node" />

import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import vercel from "../../../../vercel.json";

// The SPA must ship the same security-header policy in every serving
// variant (production Caddy, self-host Caddy, nginx, Vercel). These
// checks pin the invariants that keep the app working and framed-out:
// no wildcard default-src/frame-ancestors, scripts same-origin only
// (the Vite build has no inline scripts), camera/mic/screen-share
// allowed for calls, unused device APIs off. See the fumadocs
// configuration page ("Security headers") for the source rationale.

const read = (path: string) => readFileSync(path, "utf8");

function cspDirectives(policy: string) {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...values] = part.split(/\s+/);
        return [name, values] as const;
      }),
  );
}

function expectSpaPolicy(policy: string, label: string, securePilot = false, accountKey = false) {
  const directives = cspDirectives(policy);
  expect(directives.get("default-src"), label).toEqual(["'self'"]);
  expect(directives.get("script-src"), label).toEqual(securePilot ? ["'self'", "'wasm-unsafe-eval'"] : ["'self'"]);
  expect(directives.get("frame-ancestors"), label).toEqual(["'none'"]);
  expect(directives.get("object-src"), label).toEqual(["'none'"]);
  expect(directives.get("frame-src"), label).toEqual(["'none'"]);
  expect(directives.get("base-uri"), label).toEqual(["'self'"]);
  expect(directives.get("form-action"), label).toEqual(["'self'"]);
  // React/Astryx inline styles are the one deliberate exception.
  expect(directives.get("style-src"), label).toContain("'unsafe-inline'");
  // User media, Tenor/Giphy and link previews are https: images/media.
  if (accountKey) {
    expect(directives.get("img-src"), label).toEqual(["'self'", "data:", "blob:"]);
    expect(directives.get("media-src"), label).toEqual(["'self'", "data:", "blob:"]);
  } else expect(directives.get("img-src"), label).toContain("https:");
  expect(directives.get("media-src"), label).toContain("blob:");
  expect(directives.get("worker-src"), label).toContain("'self'");
  for (const [name, values] of directives) {
    expect(values, `${label} ${name}`).not.toContain("*");
    expect(values, `${label} ${name}`).not.toContain("'unsafe-eval'");
  }
  return directives;
}

function expectPermissionsPolicy(policy: string, label: string) {
  for (const allowed of ["camera=(self)", "microphone=(self)", "display-capture=(self)"]) {
    expect(policy, label).toContain(allowed);
  }
  for (const denied of ["geolocation=()", "payment=()", "usb=()", "bluetooth=()"]) {
    expect(policy, label).toContain(denied);
  }
}

function headerValues(config: string, name: string) {
  return [...config.matchAll(new RegExp(`${name}\\s+"([^"]+)"`, "g"))].map((m) => m[1]!);
}

it("production Caddy pins connect-src to the API/files/LiveKit domains", () => {
  const caddy = read("../../deploy/caddy/Caddyfile");
  const [policy] = headerValues(caddy, "Content-Security-Policy").filter((value) =>
    value.includes("frame-ancestors"),
  );
  const directives = expectSpaPolicy(policy!, "prod caddy");
  expect(directives.get("connect-src")).toEqual([
    "'self'",
    "https://{$API_DOMAIN}",
    "https://{$FILES_DOMAIN}",
    "https://{$LIVE_DOMAIN}",
    "wss://{$LIVE_DOMAIN}",
  ]);
  expectPermissionsPolicy(headerValues(caddy, "Permissions-Policy")[0]!, "prod caddy");
  expect(caddy).toContain('X-Frame-Options "DENY"');
  expect(caddy).toContain('Strict-Transport-Security "max-age=31536000; includeSubDomains"');
  expect(caddy).toContain('X-Content-Type-Options "nosniff"');
  expect(caddy).toContain('Referrer-Policy "strict-origin-when-cross-origin"');
});

it("self-host Caddy scopes the SPA policy to the static handle only", () => {
  const caddy = read("../../deploy/self-host/Caddyfile");
  const [policy] = headerValues(caddy, "Content-Security-Policy");
  const directives = expectSpaPolicy(policy!, "self-host caddy");
  // Same-origin API/SSE; this stack ships without LiveKit/uploads.
  expect(directives.get("connect-src")).toEqual(["'self'"]);
  expectPermissionsPolicy(headerValues(caddy, "Permissions-Policy")[0]!, "self-host caddy");
  expect(caddy).toContain('Strict-Transport-Security "max-age=31536000; includeSubDomains"');
  // Embeds/invite previews are proxied before the SPA handle and must
  // not inherit frame-ancestors 'none': the CSP lives after @api.
  expect(caddy.indexOf("Content-Security-Policy")).toBeGreaterThan(caddy.indexOf("@api"));
});

it("nginx serves the generic policy in both locations", () => {
  const nginx = read("nginx.conf");
  const policies = [...nginx.matchAll(/add_header Content-Security-Policy "([^"]+)"/g)].map(
    (m) => m[1]!,
  );
  // Server level and /assets/ remain strict; only the dedicated document has WASM.
  expect(policies).toHaveLength(4);
  for (const policy of policies.slice(0, 2)) {
    const directives = expectSpaPolicy(policy, "nginx");
    expect(directives.get("connect-src")).toEqual(["'self'", "https:", "wss:"]);
  }
  const pilot = expectSpaPolicy(policies[2]!, "nginx secure pilot", true);
  expect(pilot.get("connect-src")).toEqual(["'self'", "https:"]);
  expect(nginx).toContain("location ~ ^/secure-messages/?$");
  expect(nginx).toContain("location ~ ^/settings/encryption/?$");
  const key = expectSpaPolicy(policies[3]!, "nginx account keys", true, true);
  expect(key.get("connect-src")).toEqual(["'self'"]);
  expect(nginx).toContain('add_header Cache-Control "no-store" always;');
  const permissions = [...nginx.matchAll(/add_header Permissions-Policy "([^"]+)"/g)];
  expect(permissions).toHaveLength(4);
  expectPermissionsPolicy(permissions[0]![1]!, "nginx");
  expect(nginx).toContain('add_header X-Frame-Options "DENY" always;');
  expect(nginx).toContain("Strict-Transport-Security");
});

it("Vercel applies the SPA policy to documents, not docs/embed/API", () => {
  const entries = vercel.headers;
  const global = entries.find((entry) => entry.source === "/(.*)")!;
  const globalKeys = global.headers.map((header) => header.key);
  expect(globalKeys).toContain("X-Content-Type-Options");
  expect(globalKeys).toContain("Referrer-Policy");
  expect(globalKeys).toContain("Strict-Transport-Security");
  // The SPA CSP must not leak onto Next.js docs or frameable embeds.
  expect(globalKeys).not.toContain("Content-Security-Policy");

  const spaEntries = entries.filter((entry) =>
    entry.headers.some((header) => header.key === "Content-Security-Policy"),
  );
  expect(spaEntries.map((entry) => entry.source)).toContain("/");
  for (const entry of spaEntries) {
    expect(entry.source).not.toContain("docs");
    expect(entry.source).not.toContain("embed");
    const policy = entry.headers.find(
      (header) => header.key === "Content-Security-Policy",
    )!.value;
    const accountKey = entry.source === "/settings/(encryption/?)";
    const secure = accountKey || entry.source === "/(secure-messages/?)";
    const directives = expectSpaPolicy(policy, `vercel ${entry.source}`, secure, accountKey);
    expect(directives.get("connect-src")).toEqual(accountKey ? ["'self'"] : secure ? ["'self'", "https:"] : ["'self'", "https:", "wss:"]);
    if (secure) {
      expect(entry.headers.find(h => h.key === "Cache-Control")?.value).toBe("no-store");
      expect(entry.headers.find(h => h.key === "Referrer-Policy")?.value).toBe("no-referrer");
      expect(entry.headers.find(h => h.key === "Permissions-Policy")?.value).toContain("camera=()");
      continue;
    }
    expectPermissionsPolicy(
      entry.headers.find((header) => header.key === "Permissions-Policy")!.value,
      `vercel ${entry.source}`,
    );
    // Server-rendered invite previews live on SPA paths and carry
    // their own CSP; the SPA policy must skip ?invite= documents.
    if (entry.source.includes("register") || entry.source.includes("messages")) {
      expect(
        (entry as { missing?: { key: string }[] }).missing?.map((item) => item.key),
        entry.source,
      ).toContain("invite");
    }
  }
  // The invite-continuation referrer override stays after the global
  // entry so it wins for that route.
  const overrideIndex = entries.findIndex((entry) =>
    entry.headers.some(
      (header) => header.key === "Referrer-Policy" && header.value === "no-referrer",
    ),
  );
  expect(overrideIndex).toBeGreaterThan(entries.indexOf(global));
});

it("offline page has no inline script/style for script-src 'self' to block", () => {
  const offline = read("public/offline.html");
  expect(offline).not.toMatch(/<script(?![^>]*\bsrc=)/);
  expect(offline).not.toContain("<style");
  expect(offline).not.toContain("onclick=");
  expect(offline).toContain('src="/offline.js"');
  expect(offline).toContain('href="/offline.css"');
  const worker = read("public/sw.js");
  expect(worker).toContain('"/offline.js"');
  expect(worker).toContain('"/offline.css"');
});

it("exposes public legal and comparison routes without losing document security", () => {
  const publicPaths = ["/terms", "/privacy", "/community-guidelines", "/cookies", "/compare"];
  const cspEntry = vercel.headers.find((entry) => entry.source.includes("community-guidelines") && entry.headers.some((header) => header.key === "Content-Security-Policy"))!;
  const rule = new RegExp("^" + cspEntry.source + "$");
  expect(publicPaths.every((path) => rule.test(path) && rule.test(path + "/"))).toBe(true);
  expect(cspEntry).not.toHaveProperty("missing");
  const noindexRules = vercel.headers
    .filter((entry) => entry.headers.some((header) => header.key === "X-Robots-Tag" && header.value.includes("noindex")))
    .map((entry) => new RegExp("^" + entry.source + "$"));
  const notIndexed = (path: string) => noindexRules.some((rule) => rule.test(path));
  expect(publicPaths.map(notIndexed)).toEqual([true, true, true, false, false]);
  expect(["/identity/login", "/identity/consent"].map(notIndexed)).toEqual([true, true]);
});
