// A loopback-only browser functional test, not a production route or cryptographic audit.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright-core";
import { makeFixture } from "../fixture.mjs";
// Bundle the test device as production ESM; the matching pinned SDK, worker and WASM are same-origin assets.
const built = await build({
  configFile: false,
  publicDir: false,
  logLevel: "silent",
  build: {
    write: false,
    lib: {
      entry: fileURLToPath(new URL("device.mjs", import.meta.url)),
      formats: ["es"],
    },
    rolldownOptions: { external: ["/wire/corecrypto.js"] },
  },
});
const chunk = (Array.isArray(built) ? built[0] : built).output.find(
  (item) => item.type === "chunk" && item.isEntry,
);
assert.ok(chunk);
const files = new Map([
  ...["corecrypto.js", "worker.js", "core_crypto_ffi.wasm"].map((name) => [
    "/wire/" + name,
    [
      new URL(name, import.meta.resolve("@wireapp/core-crypto")),
      name.endsWith(".wasm") ? "application/wasm" : "application/javascript",
    ],
  ]),
]);
const server = createServer(async (req, res) => {
  if (req.url === "/device.mjs") {
    res.writeHead(200, { "Content-Type": "application/javascript" });
    res.end(chunk.code);
    return;
  }
  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html><title>Local MLS smoke test</title>");
    return;
  }
  const asset = files.get(req.url);
  if (!asset) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    res.setHeader("content-type", asset[1]);
    res.end(await readFile(asset[0]));
  } catch {
    res.writeHead(500);
    res.end();
  }
});
const dbBin = process.env.MLS_TEST_PG_BIN;
const f = await makeFixture(
  dbBin
    ? await (
        await import("../native-test-database.mjs")
      ).startTestDatabase(dbBin)
    : undefined,
);
let browser;
try {
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    headless: true,
  });
  const groupId = randomUUID(),
    outs = [];
  async function device(account) {
    const uuid = randomUUID(),
      context = await browser.newContext(),
      page = await context.newPage(),
      as = f.as({ account, device: account + "-1" });
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        outs.push(url.origin);
        return route.abort();
      }
      if (!url.pathname.startsWith("/_lab/")) return route.continue();
      const response = await as({
        method: req.method(),
        url: url.pathname.slice(5) + url.search,
        payload: req.postDataJSON() || undefined,
      });
      await route.fulfill({
        status: response.statusCode,
        contentType: "application/json",
        body: response.body,
      });
    });
    await page.goto(origin);
    await page.evaluate(
      async (opts) => {
        const { device } = await import("/device.mjs");
        await device.start(opts);
        globalThis.testDevice = device;
      },
      { uuid, groupId },
    );
    return {
      uuid,
      call: (action, value) =>
        page.evaluate(
          ([action, value]) => globalThis.testDevice[action](value),
          [action, value],
        ),
    };
  }
  const [alice, bob, carol] = await Promise.all(
    ["alice", "bob", "carol"].map(device),
  );
  await bob.call("publish");
  await carol.call("publish");
  assert.equal(await alice.call("create"), "0");
  await alice.call("add", ["bob-1", "carol-1"]);
  await bob.call("join", 1);
  await carol.call("join", 1);
  const canaries = [
    randomUUID() + " BEFORE REMOVAL",
    randomUUID() + " AFTER REMOVAL",
  ];
  const first = await alice.call("send", canaries[0]);
  assert.equal(await bob.call("read", Number(first)), canaries[0]);
  assert.equal(await carol.call("read", Number(first)), canaries[0]);
  await alice.call("remove", carol.uuid);
  assert.equal(await bob.call("consumeCommit", 3), true);
  assert.equal(await carol.call("consumeCommit", 3), false);
  const last = await alice.call("send", canaries[1]);
  assert.equal(await bob.call("read", Number(last)), canaries[1]);
  // Deliberately give the removed client access to the actual encrypted bytes; isolate MLS removal from server ACLs.
  assert.deepEqual(await carol.call("checkRemoved", Number(last)), {
    hasPlaintext: false,
    fetched: true,
  });
  const messages = await f.db.query(
    "SELECT body FROM lab_message WHERE kind='application' ORDER BY seq",
  );
  assert.equal(messages.rows.length, 2);
  for (const row of messages.rows) {
    assert.ok(row.body.length > 16);
    for (const text of canaries)
      assert.equal(Buffer.from(row.body).includes(Buffer.from(text)), false);
  }
  assert.deepEqual(outs, []);
  console.log(
    JSON.stringify({
      database: dbBin ? "PostgreSQL" : "PGlite",
      browser: browser.version(),
      devices: 3,
      interoperability: "same client library",
      applicationEnvelopes: 2,
      canariesAbsentFromRows: true,
      readBeforeRemoval: 2,
      readAfterRemoval: 1,
      removedClientCouldNotRead: true,
      externalRequests: outs.length,
    }),
  );
} finally {
  await browser?.close();
  await f.close();
  await new Promise((ok) => server.close(ok));
}
