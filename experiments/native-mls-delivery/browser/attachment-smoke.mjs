// Loopback-only test exercising actual browser file encryption AND actual MLS
// message encryption. This is not a storage service, production route, ACL
// implementation, independent protocol certification, or deployment.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright-core";
import { makeFixture } from "../fixture.mjs";

const built = await build({ configFile: false, publicDir: false, logLevel: "silent", build: {
  write: false, lib: { entry: fileURLToPath(new URL("attachment-device.mjs", import.meta.url)), formats: ["es"], fileName: "attachment-device" },
  rolldownOptions: { external: ["/wire/corecrypto.js"] },
} });
const output = (Array.isArray(built) ? built[0] : built).output;
const entry = output.find(item => item.type === "chunk" && item.isEntry);
assert.ok(entry);
const compiled = new Map(output.map(item => ["/" + item.fileName, { body: item.type === "chunk" ? item.code : item.source,
  type: item.fileName.endsWith(".wasm") ? "application/wasm" : "application/javascript" }]));
const wire = new Map(["corecrypto.js", "worker.js", "core_crypto_ffi.wasm"].map(name => ["/wire/" + name,
  [new URL(name, import.meta.resolve("@wireapp/core-crypto")), name.endsWith(".wasm") ? "application/wasm" : "application/javascript"]]));
const server = createServer(async (req, res) => {
  if (req.url === "/") { res.writeHead(200, { "content-type":"text/html" }); res.end("<!doctype html><title>Local MLS file proof</title>"); return; }
  const asset = compiled.get(req.url);
  if (asset) { res.writeHead(200, { "content-type":asset.type }); res.end(asset.body); return; }
  const item = wire.get(req.url);
  if (!item) { res.writeHead(404); res.end(); return; }
  try { res.setHeader("content-type", item[1]); res.end(await readFile(item[0])); }
  catch { res.writeHead(500); res.end(); }
});
const dbBin = process.env.MLS_TEST_PG_BIN;
const f = await makeFixture(dbBin ? await (await import("../native-test-database.mjs")).startTestDatabase(dbBin) : undefined);
const opaqueStorage = new Map();
const storageObservations = [];
let browser;
try {
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, headless: true });
  const groupId = randomUUID(), external = [];
  async function independentDevice(account) {
    const context = await browser.newContext(), page = await context.newPage();
    const as = f.as({ account, device: account + "-1" });
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) { external.push(true); return route.abort(); }
      if (url.pathname === "/_attachment/blob" && req.method() === "POST") {
        const body = req.postDataBuffer();
        if (account !== "alice" || req.headers()["content-type"] !== "application/octet-stream" || !body || body.length < 1 || body.length > 8 * 1024 * 1024) return route.fulfill({ status: 400 });
        const id = randomUUID().replaceAll("-", "");
        opaqueStorage.set(id, Buffer.from(body));
        storageObservations.push(url.pathname + JSON.stringify(req.headers()));
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id }) });
      }
      if (url.pathname.startsWith("/_attachment/blob/") && req.method() === "GET") {
        // Fixture principal check, not an implementation of production ACL.
        const stored = opaqueStorage.get(url.pathname.slice("/_attachment/blob/".length));
        if (!stored || !["bob", "carol"].includes(account)) return route.fulfill({ status: 404 });
        storageObservations.push(url.pathname + JSON.stringify(req.headers()));
        return route.fulfill({ status: 200, contentType: "application/octet-stream", body: stored });
      }
      if (!url.pathname.startsWith("/_lab/")) return route.continue();
      const response = await as({ method:req.method(), url:url.pathname.slice(5) + url.search, payload:req.postDataJSON() || undefined });
      await route.fulfill({ status:response.statusCode, contentType:"application/json", body:response.body });
    });
    await page.goto(origin);
    await page.evaluate(async opts => {
      const { attachmentDevice } = await import(opts.entry);
      await attachmentDevice.start({ uuid: opts.uuid, groupId: opts.groupId });
      globalThis.attachmentDevice = attachmentDevice;
    }, { entry: "/" + entry.fileName, uuid: randomUUID(), groupId });
    return { call: (action, value) => page.evaluate(([action, value]) => globalThis.attachmentDevice[action](value), [action, value]) };
  }
  const [alice, bob, carol] = await Promise.all(["alice", "bob", "carol"].map(independentDevice));
  await bob.call("publish"); await carol.call("publish");
  assert.equal(await alice.call("create"), "0");
  await alice.call("add", ["bob-1", "carol-1"]);
  await bob.call("join", 1); await carol.call("join", 1);
  const markers = { name: randomUUID() + ".svg", mime: "image/svg+xml", content: `<svg>${randomUUID()}</svg>` };
  const result = await alice.call("sendFile", markers);
  assert.equal(result.encryptedBytesContainNoPrivateMarkers, true);
  for (const recipient of [bob, carol]) assert.deepEqual(await recipient.call("readFile", { seq: Number(result.seq), ...markers }), { sameName: true, sameContent: true, opaqueDownload: true });
  const messages = await f.db.query("SELECT body FROM lab_message WHERE kind='application' ORDER BY seq");
  assert.equal(messages.rows.length, 1);
  assert.equal(opaqueStorage.size, 1);
  for (const marker of Object.values(markers)) {
    assert.equal(Buffer.from(messages.rows[0].body).includes(Buffer.from(marker)), false);
    const [stored] = opaqueStorage.values(); assert.equal(stored.includes(Buffer.from(marker)), false);
    assert.equal(storageObservations.some(value => value.includes(marker)), false);
  }
  assert.equal(storageObservations.length, 3);
  assert.deepEqual(external, []);
  console.log(JSON.stringify({ database: dbBin ? "PostgreSQL" : "PGlite", browser: browser.version(),
    independentDevices: 3, mlsAttachmentMessages: 1, opaqueObjects: 1, verifiedRoundTrips: 2,
    privateMarkersAbsentFromObservedStorageAndDelivery: true, externalRequests: external.length }));
} catch {
  // Avoid reporting Playwright details that may contain synthetic MLS keys,
  // descriptor JSON, identifiers, private fixture contents, or request data.
  console.error("Native attachment MLS browser fixture failed (no private diagnostics retained).");
  process.exitCode = 1;
} finally { await browser?.close(); await f.close(); await new Promise(ok => server.close(ok)); }
