import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";

import sharp from "sharp";
import { buildPublicUrl, type S3Config } from "./s3";
import { loadPublicEmbedRaster, publicEmbedRasterKey } from "./public-embed-raster";

const key = "uploads/u1/123e4567-e89b-12d3-a456-426614174000.png";
const cfg: S3Config = {
  bucket: "fixture-public", publicBase: "https://first-party.example.test/assets",
  endpoint: "https://synthetic-storage.example.test", region: "us-east-1",
  accessKeyId: "synthetic", secretAccessKey: "synthetic", maxBytes: 8 * 1024 * 1024, uploadsEnabled: true,
};
const input = { url: buildPublicUrl(cfg, key), ownerId: "u1", kind: "avatar" as const };
const fixture = () => sharp({ create: { width: 120, height: 80, channels: 3, background: "#e7712e" } }).png().toBuffer();
const readObject = (bytes: Buffer, overrides: Record<string, unknown> = {}) => ({
  contentLength: bytes.length, contentType: "image/png", body: Readable.from([bytes]), ...overrides,
});

test("raster source must be an exact canonical owned public raster, never a foreign or private URL", async () => {
  assert.equal(publicEmbedRasterKey(input, cfg), key);
  for (const url of [
    "https://tracker.example/" + key,
    "http://127.0.0.1/" + key,
    "https://first-party.example.test.evil.test/assets/" + key,
    input.url + "?token=private",
    input.url + "#fragment",
    input.url.replace("/uploads/", "/private/uploads/"),
    input.url.replace("/u1/", "/u2/"),
    input.url.replace(".png", ".svg"),
    input.url.replace(".png", ".html"),
    input.url.replace("/u1/", "/u1%2F/"),
    input.url.replace("https://", "https://user:pass@"),
  ]) {
    let calls = 0;
    assert.equal(await loadPublicEmbedRaster({ ...input, url }, {
      config: cfg, read: async () => { calls++; throw Error("must not reach storage"); },
    }), null, url);
    assert.equal(calls, 0);
  }
  assert.equal(publicEmbedRasterKey({ ...input, ownerId: "not-owner" }, cfg), null);
});

test("loader verifies length, MIME, magic, static raster, pixel count and exact-file denylist", async () => {
  const bytes = await fixture();
  const normal = await loadPublicEmbedRaster(input, { config: cfg, read: async () => readObject(bytes) });
  assert.ok(normal);
  assert.equal((await sharp(normal).metadata()).format, "png");
  for (const object of [
    readObject(bytes, { contentLength: 4 * 1024 * 1024 + 1 }),
    readObject(bytes, { contentLength: bytes.length + 1 }),
    readObject(bytes, { contentLength: bytes.length - 1 }),
    readObject(bytes, { contentType: "image/svg+xml" }),
    readObject(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")),
    readObject(Buffer.from("not-a-raster")),
  ]) {
    assert.equal(await loadPublicEmbedRaster(input, { config: cfg, read: async () => object }), null);
  }
  assert.equal(await loadPublicEmbedRaster(input, { config: cfg, read: async () => readObject(bytes), deniedHashes: createHash("sha256").update(bytes).digest("hex") }), null);
  assert.equal(await loadPublicEmbedRaster(input, { config: cfg, read: async () => readObject(bytes), deniedHashes: "invalid-list" }), null);
  const huge = await sharp({ create: { width: 4100, height: 4100, channels: 3, background: "#000" } }).png().toBuffer();
  assert.equal(await loadPublicEmbedRaster(input, { config: cfg, read: async () => readObject(huge) }), null);
});

test("actual SDK reads only configured loopback public bucket/key, not the user-facing source URL", async t => {
  const bytes = await fixture();
  let requests = 0;
  let authorized = false;
  const server = createServer((req, res) => {
    requests++;
    if (req.method !== "GET" || new URL(req.url ?? "/", "http://127.0.0.1").pathname !== "/fixture-public/" + key) {
      res.writeHead(404).end(); return;
    }
    authorized = Boolean(req.headers.authorization);
    res.writeHead(200, { "content-type": "image/png", "content-length": bytes.length });
    res.end(bytes);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const config = { ...cfg, endpoint: "http://127.0.0.1:" + address.port };
  const result = await loadPublicEmbedRaster(input, { config });
  assert.ok(result);
  assert.equal(requests, 1);
  assert.equal(authorized, true);
  assert.equal((await sharp(result).metadata()).format, "png");
});

test("anonymous raster work admits only a small fixed number of concurrent reads and releases slots", async () => {
  const bytes = await fixture();
  let started = 0;
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const read = async () => { started++; await gate; return readObject(bytes); };
  const inflight = Array.from({ length: 5 }, () => loadPublicEmbedRaster(input, { config: cfg, read }));
  try {
    assert.equal(started, 3);
    assert.equal(await inflight[3], null);
    assert.equal(await inflight[4], null);
  } finally { finish(); }
  for (const image of (await Promise.all(inflight)).slice(0, 3)) assert.ok(image);
  assert.ok(await loadPublicEmbedRaster(input, { config: cfg, read: async () => readObject(bytes) }));
});
