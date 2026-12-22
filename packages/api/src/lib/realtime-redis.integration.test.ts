import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Redis from "ioredis";

import { closeRealtimeRedis, initRealtimeRedis, publish, subscribe } from "./realtime";
import { encodeEnvelope, REALTIME_CHANNEL } from "./redis";

async function eventually(check: () => boolean | Promise<boolean>, description: string) {
  const end = Date.now() + 8_000;
  do {
    if (await check()) return;
    await delay(25);
  } while (Date.now() < end);
  assert.fail(description);
}

test("local delivery survives unavailable Redis; a recovered bridge routes and deduplicates remote events", {
  skip: process.env.RUN_REALTIME_REDIS !== "1", timeout: 30_000,
}, async (t) => {
  const target = new URL(process.env.REDIS_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(target.protocol, "redis:");
  assert.equal(target.hostname, "127.0.0.1");
  const remote = new Redis(target.toString(), { lazyConnect: true, retryStrategy: () => null });
  t.after(() => remote.disconnect());
  await remote.connect();
  const sockets = new Set<Socket>();
  let accepting = false;
  let rejectedConnections = 0;
  // Interrupt only this bridge, never the independent synthetic Redis or
  // any other clients sharing it. A failed handshake rejects connect().
  const proxy = createServer((client) => {
    if (!accepting) {
      rejectedConnections++;
      client.destroy();
      return;
    }
    const server = connect(Number(target.port || 6379), target.hostname);
    for (const [socket, peer] of [[client, server], [server, client]] as const) {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.once("close", () => { sockets.delete(socket); peer.destroy(); });
      socket.pipe(peer);
    }
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(async () => {
    await closeRealtimeRedis();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  });
  const proxied = new URL(target);
  proxied.port = String((proxy.address() as AddressInfo).port);
  const subscribers = async () => Number((await remote.pubsub("NUMSUB", REALTIME_CHANNEL))[1]);
  const initial = await subscribers();
  initRealtimeRedis({ REDIS_URL: proxied.toString() });
  const recipient = randomUUID();
  const session: string[] = [], wrong: string[] = [];
  t.after(subscribe(recipient, event => session.push(event.id!)));
  t.after(subscribe(randomUUID(), event => wrong.push(event.id!)));

  await eventually(() => rejectedConnections >= 2, "both clients should see the initial outage");
  publish([recipient], { id: "local-outage", type: "read" });
  assert.deepEqual(session, ["local-outage"]);
  accepting = true;
  await eventually(async () => await subscribers() === initial + 1, "subscriber did not recover after initial connect failure");
  const send = async (id: string) => {
    const raw = encodeEnvelope({ id, origin: "synthetic-remote", userIds: [recipient], event: { id, type: "read" } });
    await remote.publish(REALTIME_CHANNEL, raw);
    await remote.publish(REALTIME_CHANNEL, raw);
    await eventually(() => session.includes(id), "remote event never reached the local session");
  };
  await send("remote-recovered");
  accepting = false;
  for (const socket of sockets) socket.destroy();
  await eventually(async () => await subscribers() === initial, "subscription did not close");
  publish([recipient], { id: "local-offline-again", type: "read" });
  accepting = true;
  await eventually(async () => await subscribers() === initial + 1, "subscriber did not recover after a later disconnect");
  publish([recipient], { id: "local-with-echo", type: "read" });
  await send("remote-again");
  assert.deepEqual(session, ["local-outage", "remote-recovered", "local-offline-again", "local-with-echo", "remote-again"]);
  assert.deepEqual(wrong, []);
  await closeRealtimeRedis();
  await eventually(async () => await subscribers() === initial, "bridge left a subscription behind");
});
