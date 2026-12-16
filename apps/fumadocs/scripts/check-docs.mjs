// Run against the local Next server, without a database or user session.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const origin = "http://127.0.0.1:4000";
const content = new URL("../content/docs/", import.meta.url);
const { pages } = JSON.parse(await readFile(new URL("meta.json", content), "utf8"));

async function get(path, type) {
  const res = await fetch(origin + path, { redirect: "manual" });
  assert.equal(res.status, 200, path);
  assert.ok(res.headers.get("content-type")?.includes(type), path + " content type");
  return res.text();
}

const home = await fetch(origin, { redirect: "manual" });
assert.ok([307, 308].includes(home.status));
assert.equal(new URL(home.headers.get("location"), origin).pathname, "/docs");

const index = await get("/llms.txt", "text/plain");
const full = await get("/llms-full.txt", "text/plain");
const routes = new Set(pages.map((slug) => slug === "index" ? "/docs" : "/docs/" + slug));
for (const slug of pages) {
  const path = slug === "index" ? "/docs" : "/docs/" + slug;
  const source = await readFile(new URL(slug + ".mdx", content), "utf8");
  const title = source.match(/^title: (.+)$/m)?.[1];
  assert.ok(title, slug + " title");
  const html = await get(path, "text/html");
  assert.ok(html.includes(title), path + " page");
  assert.ok(index.includes("(" + path + ".md)"), path + " index");
  assert.ok(full.includes("# " + title + " (" + path + ")"), path + " full export");
  const markdown = await get(path + ".md", "text/");
  assert.ok(markdown.includes(title), path + " markdown");
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
    if (href.startsWith("#")) continue;
    const url = new URL(href, origin + path);
    if (url.origin === origin && url.pathname.startsWith("/docs")) {
      assert.ok(routes.has(url.pathname), path + " broken link: " + href);
    }
  }
}

const results = JSON.parse(await get("/api/search?query=token", "application/json"));
assert.ok(results.some((item) => item.url.startsWith("/docs/bot-api")), "token search");
console.log("Verified redirect, " + routes.size + " pages, links, Markdown, exports and search.");
