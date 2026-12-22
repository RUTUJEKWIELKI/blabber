/// <reference types="node" />

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { expect, it } from "vitest";

// Run the actual worker's registered callbacks without a network or browser cache.
function worker() {
  const handlers = new Map<string, (event: unknown) => void>();
  const entries = new Map<string, string>([["/index.html", "app shell"]]);
  const deleted: string[] = [];
  let offline = false;
  const origin = "https://local.example";
  const cache = {
    match: async (key: string) => entries.get(key),
    put: async (key: string, value: string) => entries.set(key, value),
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    URL,
    self: {
      location: { origin },
      addEventListener: (name: string, callback: (event: unknown) => void) => handlers.set(name, callback),
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async () => cache,
      keys: async () => ["other-project", "incommon-shell-v3", "incommon-shell-v4"],
      delete: async (key: string) => deleted.push(key),
    },
    fetch: async ({ url, policy }: { url: string; policy: string }) => {
      if (offline) throw new Error("offline");
      return {
        ok: true, status: 200, redirected: false,
        headers: { get: (name: string) => name === "content-type" ? "text/html" : policy },
        clone: () => url,
      };
    },
  });
  async function navigate(path: string, policy = "public") {
    let result: Promise<unknown> | undefined;
    handlers.get("fetch")!({
      request: { url: origin + path, method: "GET", mode: "navigate", policy },
      respondWith: (response: Promise<unknown>) => { result = response; },
    });
    return result;
  }
  async function activate() {
    let task: Promise<unknown> | undefined;
    handlers.get("activate")!({ waitUntil: (value: Promise<unknown>) => { task = value; } });
    await task;
  }
  return { navigate, entries, deleted, activate, disconnect: () => { offline = true; } };
}

it("does not replay a docs page, user content or a private navigation as the offline shell", async () => {
  const w = worker();
  for (const path of [
    "/docs", "/docs/first-bot", "/rss/users/ada.xml", "/feed/users/ada.json", "/sitemap.xml",
    "/og/posts/example.svg", "/oembed", "/s/posts/example", "/embed/posts/example", "/api/events",
  ]) {
    expect(await w.navigate(path), path).toBeUndefined();
  }
  await w.navigate("/posts/example");
  await w.navigate("/?returnTo=example");
  await w.navigate("/", "private");
  await w.navigate("/index.html", "no-store");
  w.disconnect();
  expect(await w.navigate("/")).toBe("app shell");
});

it("refreshes only the public app shell and removes only older incommon caches", async () => {
  const w = worker();
  await w.activate();
  expect(w.deleted).toEqual(["incommon-shell-v3"]);
  await w.navigate("/index.html");
  expect(w.entries.get("/index.html")).toBe("https://local.example/index.html");
});
