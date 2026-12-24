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
    "/secure-messages", "/secure-messages/", "/_matrix/client/v3/sync",
    "/identity/login?oauth_query=signed", "/identity/consent?oauth_query=signed",
    "/.well-known/oauth-authorization-server/api/auth",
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

function assetWorker() {
  const handlers = new Map<string, (event: unknown) => void>();
  const entries = new Map<string, Response>();
  const fetched: { path: string; cache?: RequestCache }[] = [];
  const replies = new Map<string, Response>();
  const origin = "https://local.example";
  const pathOf = (request: string | Request) =>
    new URL(typeof request === "string" ? request : request.url, origin).pathname;
  const cache = {
    match: async (key: string | Request) => entries.get(pathOf(key))?.clone(),
    put: async (key: string | Request, response: Response) => { entries.set(pathOf(key), response); },
    addAll: async (paths: string[]) => { for (const path of paths) entries.set(path, new Response("shell")); },
    delete: async (key: string | Request) => entries.delete(pathOf(key)),
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    URL,
    self: {
      location: { origin },
      addEventListener: (name: string, callback: (event: unknown) => void) => handlers.set(name, callback),
    },
    caches: { open: async () => cache },
    fetch: async (request: string | Request, init?: RequestInit) => {
      const path = pathOf(request);
      fetched.push({ path, cache: init?.cache });
      const reply = replies.get(path);
      if (!reply) throw new Error("offline");
      return reply.clone();
    },
  });
  async function asset(path: string) {
    const tasks: Promise<unknown>[] = [];
    let result: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: new Request(origin + path),
      respondWith: (response: Promise<Response>) => { result = response; },
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
    });
    const response = await result;
    await Promise.all(tasks);
    return response;
  }
  async function install() {
    let task: Promise<unknown> | undefined;
    handlers.get("install")!({ waitUntil: (value: Promise<unknown>) => { task = value; } });
    await task;
  }
  function respond(path: string, mime: string, body: string) {
    replies.set(path, new Response(body, { headers: { "content-type": mime } }));
  }
  return { entries, replies, fetched, asset, install, respond };
}

it.each([
  ["/assets/index-abc.css", "text/css; charset=utf-8"],
  ["/assets/index-abc.js", "application/javascript; charset=utf-8"],
  ["/assets/chunk-abc.mjs", "text/javascript"],
])("does not persist HTML as %s and can use a later correct response offline", async (path, mime) => {
  const w = assetWorker();
  w.respond(path, "text/html", "<html>fallback</html>");
  expect((await w.asset(path))?.headers.get("content-type")).toBe("text/html");
  expect(w.entries.has(path)).toBe(false);
  w.respond(path, mime, "current asset");
  expect(await (await w.asset(path))?.text()).toBe("current asset");
  w.replies.delete(path);
  expect(await (await w.asset(path))?.text()).toBe("current asset");
  expect(w.fetched).toHaveLength(2);
});

it("evicts the wrong cached response and reloads the same URL without dropping valid neighbors", async () => {
  const w = assetWorker();
  const path = "/assets/main-123.css";
  w.entries.set(path, new Response("old app shell", { headers: { "content-type": "text/html" } }));
  w.entries.set("/assets/other.css", new Response("other", { headers: { "content-type": "text/css" } }));
  w.respond(path, "text/css", ".current{}");
  expect(await (await w.asset(path))?.text()).toBe(".current{}");
  expect(w.fetched).toEqual([{ path, cache: "reload" }]);
  expect(await w.entries.get(path)?.clone().text()).toBe(".current{}");
  expect(await (await w.asset("/assets/other.css"))?.text()).toBe("other");
});

it("never falls back to the old HTML when the replacement asset is offline", async () => {
  const w = assetWorker();
  const path = "/assets/module.js";
  w.entries.set(path, new Response("wrong", { headers: { "content-type": "text/html" } }));
  await expect(w.asset(path)).rejects.toThrow("offline");
  expect(w.entries.has(path)).toBe(false);
});

it("requires real offline CSS and JS before updating the precached shell", async () => {
  const w = assetWorker();
  w.respond("/offline.css", "text/css", ".offline{}");
  w.respond("/offline.js", "text/html", "<html></html>");
  await expect(w.install()).rejects.toThrow("/offline.js");
  expect(w.entries.size).toBe(0);
  w.replies.set("/offline.js", new Response("void 0", { headers: {
    "content-type": "text/javascript", "cache-control": "no-store",
  } }));
  await w.install();
  expect(await w.entries.get("/offline.css")?.text()).toBe(".offline{}");
  expect(await w.entries.get("/offline.js")?.text()).toBe("void 0");
  expect(w.entries.has("/offline.html")).toBe(true);
});
