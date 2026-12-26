import assert from "node:assert/strict";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDevicePilot } from "./native-mls-device";

const run = process.env.RUN_NATIVE_MLS_DEVICE_PG === "1";
const origin = "http://127.0.0.1:38319";

async function freshBinding() {
  const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const bindingPublicKey = Buffer.from(await webcrypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
  return {
    bindingPublicKey,
    async sign(challenge: {
      origin: string; expectedOwnerId: string; operation: string; challengeId: string;
      deviceId: string; accountUuid: string; expiresAt: string; bindingPublicKey: string;
    }, claimedMlsPublicKey: string) {
      // Independently construct wire bytes; do not call the server transcript helper.
      const bytes = Buffer.from(JSON.stringify(["incommon:native-mls-device:v1", challenge.operation,
        challenge.origin, challenge.expectedOwnerId, challenge.challengeId, challenge.deviceId,
        challenge.accountUuid, challenge.expiresAt, challenge.bindingPublicKey, claimedMlsPublicKey]), "utf8");
      return Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, bytes)).toString("base64url");
    },
  };
}

test("candidate endpoints fail closed on lifecycle changes and bound outstanding proofs per account", { skip: !run }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));

  const db = createPrismaClient({ DATABASE_URL: url.href });
  const a = randomUUID(), b = randomUUID(), sessionA = randomUUID(), sessionB = randomUUID();
  await db.user.createMany({ data: [a, b].map(id => ({
    id, name: "Native candidate adversarial fixture", email: id + "@example.test",
  })) });
  await db.session.createMany({ data: [[a, sessionA], [b, sessionB]].map(([userId, id]) => ({
    id: id!, userId: userId!, token: randomUUID(), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000),
  })) });
  const alice = Fastify(), bob = Fastify();
  registerNativeMlsDevicePilot(alice, { db, origin, redis: null, session: async () => ({ userId: a, sessionId: sessionA }) });
  registerNativeMlsDevicePilot(bob, { db, origin, redis: null, session: async () => ({ userId: b, sessionId: sessionB }) });
  t.after(async () => {
    await Promise.all([alice.close(), bob.close()]);
    await db.accountState.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.accountDeletion.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.user.deleteMany({ where: { id: { in: [a, b] } } });
    await db.$disconnect();
  });

  const api = (app: typeof alice, action: string, payload: object, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: "/api/secure-messages/mls/device/" + action, payload,
      headers: { origin, "content-type": "application/json", ...headers } });
  const binding = await freshBinding(), claimed = randomBytes(32).toString("base64url");
  const enroll = { expectedOwnerId: a, operation: "enroll", bindingPublicKey: binding.bindingPublicKey };
  assert.equal((await api(alice, "challenge", enroll, { authorization: "Bearer not-a-fixture-session" })).statusCode, 403);
  assert.equal((await api(alice, "challenge", enroll, { origin: origin + "/" })).statusCode, 403);
  assert.equal(await db.nativeMlsIdentity.count({ where: { ownerId: a } }), 0);
  const started = await api(alice, "challenge", enroll);
  assert.equal(started.statusCode, 200);
  const c = started.json();
  const completed = await api(alice, "complete", {
    expectedOwnerId: a, challengeId: c.challengeId, signature: await binding.sign(c, claimed), mlsPublicKey: claimed,
  });
  assert.equal(completed.statusCode, 200);
  assert.equal(completed.json().credentialState, "candidate");
  const check = { expectedOwnerId: a, operation: "check", deviceId: c.deviceId };
  const pending = (await api(alice, "challenge", check)).json();
  const proof = { expectedOwnerId: a, challengeId: pending.challengeId, signature: await binding.sign(pending, claimed) };
  const denyAll = async () => {
    for (const [action, payload] of [
      ["challenge", check], ["complete", proof], ["list", { expectedOwnerId: a }], ["revoke", { expectedOwnerId: a, deviceId: c.deviceId }],
    ] as const) {
      const result = await api(alice, action, payload);
      assert.equal(result.statusCode, 403, action);
      assert.deepEqual(result.json(), { error: "forbidden" });
      assert.equal(result.headers["cache-control"], "private, no-store");
    }
    assert.equal((await db.nativeMlsDevice.findUniqueOrThrow({ where: { id: c.deviceId } })).revokedAt, null);
  };
  await db.accountState.create({ data: { userId: a, deactivatedAt: new Date() } });
  await denyAll();
  await db.accountState.update({ where: { userId: a }, data: { deactivatedAt: null } });
  const deletion = await db.accountDeletion.create({ data: { userId: a, deleteAfter: new Date(Date.now() + 86400000) } });
  await denyAll();
  await db.accountDeletion.update({ where: { id: deletion.id }, data: { cancelledAt: new Date() } });
  const list = await api(alice, "list", { expectedOwnerId: a });
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.json().devices.map((device: { id: string }) => device.id), [c.deviceId]);
  assert.equal((await api(bob, "list", { expectedOwnerId: b })).json().devices.length, 0);

  const otherBinding = await freshBinding();
  const otherEnroll = { expectedOwnerId: b, operation: "enroll", bindingPublicKey: otherBinding.bindingPublicKey };
  const reservations: string[] = [];
  for (let i = 0; i < 8; i++) {
    const offer = await api(bob, "challenge", otherEnroll);
    assert.equal(offer.statusCode, 200);
    reservations.push(offer.json().challengeId);
  }
  assert.equal(new Set(reservations).size, 8);
  assert.equal(await db.nativeMlsDevice.count({ where: { ownerId: b } }), 0);
  const limited = await api(bob, "challenge", otherEnroll);
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers["retry-after"], "60");
  await db.nativeMlsDeviceChallenge.update({ where: { id: reservations[0]! }, data: {
    createdAt: new Date(Date.now() - 120000), expiresAt: new Date(Date.now() - 1000),
  } });
  const replacement = await api(bob, "challenge", otherEnroll);
  assert.equal(replacement.statusCode, 200);
  assert.equal(await db.nativeMlsDeviceChallenge.count({ where: { ownerId: b } }), 8);
  assert.equal(await db.nativeMlsDeviceChallenge.count({ where: { id: reservations[0]! } }), 0);
  assert.equal(await db.nativeMlsDevice.count({ where: { ownerId: a, revokedAt: null } }), 1);
});
