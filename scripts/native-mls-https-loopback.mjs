// Test-only HTTPS gateway for built assets and the real loopback Fastify API.
// This models the configured Vercel document headers/SPA rewrites, not Vercel's
// infrastructure. Do not mount this script or its historical worker publicly.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:https";
import { request as upstream } from "node:http";
import { join, resolve, extname, sep } from "node:path";

const env = process.env;
assert.equal(env.NATIVE_MLS_LOCAL_HTTPS_SMOKE, "1");
assert.equal(env.NODE_ENV, "test");
assert.equal(env.CI, "true");
const origin = "https://localhost:3001";
assert.equal(env.BETTER_AUTH_URL, origin);
assert.equal(env.CORS_ORIGIN, origin);
const db = new URL(env.DATABASE_URL);
assert.equal(db.origin, "null");
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.port, "38319");
assert.equal(db.pathname, "/blabber_test");
const tmp = await realpath(env.NATIVE_MLS_HTTPS_FIXTURE_DIR);
assert.match(tmp, /^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+$/);
const certificate = await readFile(join(tmp, "cert.pem"));
const secretKey = await readFile(join(tmp, "key.pem"));
const config = JSON.parse(await readFile("vercel.json", "utf8"));
const dist = await realpath(join(tmp, "dist"));
const prior = await readFile(
  "apps/server/test/fixtures/prior-native-mls-shell-worker.js",
);
// Actual pre-upgrade worker from e0bfdec, pinned here so CI need not fetch an old ref.
assert.equal(
  createHash("sha256").update(prior).digest("hex"),
  "4e092695f86ae892b09a0637ead4d53adab88bc41b84ef70f76c279e04848a16",
);
const matches = (rule, path) => new RegExp("^" + rule.source + "$").test(path);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".webmanifest": "application/manifest+json",
};
const serve = (req, res, status, contentType, body) => {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  res.end(req.method === "HEAD" ? undefined : body);
};
function proxy(req, res) {
  // Fixed destination only; never let a request choose another upstream.
  const headers = {
    ...req.headers,
    host: "localhost:3001",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "localhost:3001",
  };
  delete headers["x-forwarded-for"];
  delete headers["forwarded"];
  const target = upstream(
    {
      hostname: "127.0.0.1",
      port: 3000,
      path: req.url,
      method: req.method,
      headers,
    },
    (up) => {
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    },
  );
  target.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.on("aborted", () => target.destroy());
  res.on("close", () => target.destroy());
  req.pipe(target);
}
const server = createServer(
  { cert: certificate, key: secretKey },
  async (req, res) => {
    try {
      if (
        req.headers.host !== "localhost:3001" ||
        !req.url?.startsWith("/") ||
        req.url.startsWith("//")
      ) {
        res.writeHead(400).end();
        return;
      }
      const path = new URL(req.url, origin).pathname;
      if (/^\/(?:api|trpc|events)(?:\/|$)/.test(path) || path === "/health") {
        proxy(req, res);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405).end();
        return;
      }
      for (const rule of config.headers)
        if (matches(rule, path))
          for (const header of rule.headers)
            res.setHeader(header.key, header.value);
      if (
        path === "/sw.js" &&
        (await readFile(join(tmp, "worker-version"), "utf8")).trim() === "prior"
      ) {
        serve(req, res, 200, mime[".js"], prior);
        return;
      }
      if (path === "/fixture-other-scope/sw.js") {
        serve(
          req,
          res,
          200,
          mime[".js"],
          "self.addEventListener('install',()=>self.skipWaiting());",
        );
        return;
      }
      // Use the real configured SPA rewrite, retaining the requested document CSP.
      const rewrite = config.services?.web?.rewrites?.find((rule) =>
        matches(rule, path),
      );
      const requested = decodeURIComponent(
        path === "/" ? "/index.html" : (rewrite?.destination ?? path),
      );
      const target = resolve(dist, "." + requested);
      if (!target.startsWith(dist + sep)) {
        res.writeHead(400).end();
        return;
      }
      const info = await stat(target).catch(() => null);
      if (!info?.isFile()) {
        res.writeHead(404).end();
        return;
      }
      if (extname(target) === ".html")
        assert.ok(
          res.getHeader("Content-Security-Policy"),
          "Every exercised document must receive configured CSP",
        );
      res.setHeader(
        "Content-Type",
        mime[extname(target)] ?? "application/octet-stream",
      );
      res.setHeader("Content-Length", info.size);
      res.setHeader("Cache-Control", "no-store");
      res.writeHead(200);
      if (req.method === "HEAD") res.end();
      else createReadStream(target).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  },
);
server.listen(3001, "127.0.0.1", () =>
  console.log("Disposable HTTPS built-document gateway ready"),
);
