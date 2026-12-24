// Run against the local Next server, without a database or user session.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const origin = "http://127.0.0.1:4000";
const content = new URL("../content/docs/", import.meta.url);
async function findPages(directory, prefix = "") {
  const members = await readdir(directory, { withFileTypes: true });
  const result = [];
  for (const member of members) {
    const name = prefix + member.name;
    if (member.isDirectory()) result.push(...await findPages(new URL(member.name + "/", directory), name + "/"));
    if (member.isFile() && name.endsWith(".mdx")) {
      const slug = name.replace(/\.mdx$/, "").replace(/(^|\/)index$/, "");
      result.push({ slug: name, path: slug ? "/docs/" + slug.replace(/\/$/, "") : "/docs" });
    }
  }
  return result;
}
const pages = await findPages(content);

async function get(path, type) {
  const res = await fetch(origin + path, { redirect: "manual" });
  assert.equal(res.status, 200, path);
  assert.ok(res.headers.get("content-type")?.includes(type), path + " content type");
  return res.text();
}

async function checkSocialImage(html, pagePath) {
  const match = html.match(/<meta property="og:image" content="([^"]+)"/);
  assert.ok(match, pagePath + " has server-rendered Open Graph artwork");
  const url = new URL(match[1]);
  assert.ok(["http:", "https:"].includes(url.protocol), pagePath + " absolute image URL");
  assert.match(url.pathname, /^\/og\/docs\/.*image\.png$/);
  for (const [field, value] of [["type", "image/png"], ["width", "1200"], ["height", "630"]]) {
    assert.ok(html.includes(`<meta property="og:image:${field}" content="${value}"`), pagePath + " image " + field);
  }
  // Inspect bytes from the same local build even when metadata declares a
  // production hostname. Do not fetch any external or token-bearing URL.
  const response = await fetch(origin + url.pathname, { redirect: "manual" });
  assert.equal(response.status, 200, pagePath + " image status");
  assert.match(response.headers.get("content-type") ?? "", /^image\/png(?:;|$)/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", pagePath + " PNG signature");
  assert.equal(bytes.readUInt32BE(16), 1200, pagePath + " PNG width");
  assert.equal(bytes.readUInt32BE(20), 630, pagePath + " PNG height");
}

const home = await fetch(origin, { redirect: "manual" });
assert.ok([307, 308].includes(home.status));
assert.equal(new URL(home.headers.get("location"), origin).pathname, "/docs");

const index = await get("/llms.txt", "text/plain");
const full = await get("/llms-full.txt", "text/plain");
const routes = new Set(pages.map(({ path }) => path));
for (const { slug, path } of pages) {
  const source = await readFile(new URL(slug, content), "utf8");
  const title = source.match(/^title: (.+)$/m)?.[1];
  assert.ok(title, slug + " title");
  const html = await get(path, "text/html");
  assert.ok(html.includes(title), path + " page");
  await checkSocialImage(html, path);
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
const firstBotResults = JSON.parse(await get("/api/search?query=first%20bot", "application/json"));
assert.ok(firstBotResults.some((item) => item.url.startsWith("/docs/first-bot")), "first bot search");
const developerResults = JSON.parse(await get("/api/search?query=developer%20settings", "application/json"));
assert.ok(developerResults.some((item) => item.url === "/docs/using-incommon#developer-settings"), "developer settings search");
const firstBot = await get("/docs/first-bot.md", "text/");
for (const step of ["/developers", "INCOMMON_TOKEN", "node --env-file=.env first-bot.mjs", "Revoke"]) {
  assert.ok(firstBot.includes(step), "first bot instructions: " + step);
}
const identityPath = "/docs/sign-in-with-incommon";
const identityResults = JSON.parse(await get("/api/search?query=Sign%20in%20with%20Incommon", "application/json"));
assert.ok(identityResults.some((item) => item.url.startsWith(identityPath)), "identity guide search");
const identityGuide = await get(identityPath + ".md", "text/");
for (const check of ["oidc.authorizationCodeGrant", "expectedState", "expectedNonce", "pkceCodeVerifier", "oidc.enableNonRepudiationChecks"]) {
  assert.ok(identityGuide.includes(check), "identity guide example: " + check);
}
const realtimeResults = JSON.parse(await get("/api/search?query=realtime%20quickstart", "application/json"));
assert.ok(realtimeResults.some((item) => item.url.startsWith("/docs/realtime")), "realtime quickstart search");
const realtimeDoc = await get("/docs/realtime.md", "text/");
assert.ok(realtimeDoc.includes("GET /api/events"), "realtime auth route");
assert.ok(realtimeDoc.includes("useChatEvents"), "shared web hub example");
const openApi = JSON.parse(await get("/openapi/bot-v1.json", "application/json"));
assert.ok(openApi.openapi.startsWith("3.1."));
for (const [path, methods] of Object.entries({
  "/tokens": ["get", "post"],
  "/tokens/{id}": ["delete"],
  "/me": ["get"],
  "/posts": ["get", "post"],
})) {
  for (const method of methods) assert.ok(openApi.paths[path]?.[method], method + " " + path);
}
console.log("Verified redirect, " + routes.size + " pages, links, raster previews, Markdown, exports, search and Bot API OpenAPI.");
