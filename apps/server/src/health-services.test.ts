import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import test, { type TestContext } from "node:test";

import Fastify from "fastify";

import { checkRedis } from "./health-services";
import { registerPlatformRoutes } from "./platform";

async function redisFixture(t: TestContext, handle: (socket: Socket) => void) {
  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "127.0.0.1:" + address.port;
}

test("Redis probes require a complete successful AUTH and PING exchange", async (t) => {
  const refused = await redisFixture(t, socket => {
    socket.once("data", () => socket.end("-WRONGPASS authentication failed\r\n+PONG\r\n"));
  });
  assert.equal(await checkRedis({ REDIS_URL: "redis://:wrong@" + refused }), "error");
  const host = await redisFixture(t, socket => {
    let packet = "";
    socket.on("data", data => {
      packet += data.toString();
      if (!packet.endsWith("PING\r\n")) return;
      assert.equal(packet, "*3\r\n$4\r\nAUTH\r\n$3\r\napp\r\n$6\r\na b:ą\r\n*1\r\n$4\r\nPING\r\n");
      socket.write("+OK\r\n+PO");
      setImmediate(() => socket.end("NG\r\n"));
    });
  });
  assert.equal(await checkRedis({ REDIS_URL: "redis://app:a%20b%3A%C4%85@" + host }), "ok");
  assert.equal(await checkRedis({ REDIS_URL: "redis://:%gg@" + host }), "error");
  assert.equal(await checkRedis({ REDIS_URL: "http://" + host }), "error");
  assert.equal(await checkRedis({}), "not_configured");
});

test("Redis early close cannot hang health or mask database failure", { timeout: 5000 }, async (t) => {
  const host = await redisFixture(t, socket => socket.end());
  const env = process.env;
  process.env = { ...env, REDIS_URL: "redis://" + host, S3_BUCKET: "", S3_ENDPOINT: "" };
  t.after(() => { process.env = env; });
  let available = true;
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  registerPlatformRoutes(app as never, {
    db: { $queryRaw: async () => {
      if (!available) throw new Error("Synthetic database failure");
      return [];
    } } as never,
    webOrigin: "https://web.example.test", serverOrigin: "https://api.example.test",
  });
  const healthy = await app.inject({ method: "GET", url: "/health" });
  assert.equal(healthy.statusCode, 200);
  assert.equal(healthy.json().status, "degraded");
  assert.equal(healthy.json().services.redis, "error");
  available = false;
  const down = await app.inject({ method: "GET", url: "/health" });
  assert.equal(down.statusCode, 503);
  assert.equal(down.json().code, "DB_UNAVAILABLE");
  assert.equal(down.headers["retry-after"], "10");
  assert.ok(!down.body.includes("Synthetic"));
});

test("overlapping health requests share live probes but do not cache success or failure", async (t) => {
  const prior = process.env;
  process.env = { ...prior, REDIS_URL: "", S3_BUCKET: "", S3_ENDPOINT: "" };
  t.after(() => { process.env = prior; });
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  let queueReads = 0;
  let requests = 0;
  let available = true;
  app.addHook("onRequest", async () => {
    if (++requests === 12) setImmediate(release);
  });
  registerPlatformRoutes(app as never, {
    db: {
      $queryRaw: async () => {
        ++calls;
        await gate;
        if (!available) throw new Error("Synthetic outage");
        return [];
      },
      job: { count: async () => { ++queueReads; return 0; } },
    } as never,
    webOrigin: "https://web.example.test", serverOrigin: "https://api.example.test",
  });
  const hit = () => app.inject({ method: "GET", url: "/health" });
  const responses = await Promise.all(Array.from({ length: 12 }, hit));
  assert.ok(responses.every(r => r.statusCode === 200 && r.json().services.database === "ok"));
  assert.equal(calls, 1);
  assert.equal(queueReads, 2);
  available = false;
  const down = await hit();
  assert.equal(down.statusCode, 503);
  assert.equal(down.json().code, "DB_UNAVAILABLE");
  available = true;
  assert.equal((await hit()).statusCode, 200);
  assert.equal(calls, 4); // success + two failure attempts + recovery
});
