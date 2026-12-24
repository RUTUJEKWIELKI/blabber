import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDmPilot } from "./native-mls-dm";

const run = process.env.RUN_NATIVE_MLS_DM_PG === "1";
const origin = "http://127.0.0.1:38320";
const prefix = "/api/secure-messages/mls/conversation/";
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("base64url");
// Transport-only fixture bytes: cryptographic package/roster/epoch verification
// is a separate real-Wire browser test. No plaintext message is sent to this API.
const opaque = () => randomBytes(48).toString("base64url");
type Action = "status" | "request" | "consent" | "publishPackage" | "claimPackage" | "commit" | "read" | "confirm" | "send";
type FixtureDevice = Awaited<ReturnType<typeof freshDevice>>;

async function freshDevice(ownerId: string, accountUuid = randomUUID(), sessionId = randomUUID()) {
  const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  return {
    ownerId, sessionId, accountUuid, deviceId: randomBytes(8).toString("hex"),
    bindingPublicKey: Buffer.from(await webcrypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url"),
    mlsPublicKey: randomBytes(32).toString("base64url"),
    async sign(value: string) {
      return Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, Buffer.from(value))).toString("base64url");
    },
  };
}

test("the native DM transport authenticates exact operations and enforces fixed paired quarantine, idempotency and live revocation", { skip: !run }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));

  const db = createPrismaClient({ DATABASE_URL: url.href });
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const alice = await freshDevice(a), bob = await freshDevice(b), outsider = await freshDevice(c);
  const extra = await freshDevice(a, alice.accountUuid, alice.sessionId);
  const extraSession = randomUUID(), expiredSession = randomUUID();
  const ids = [a, b, c];
  const conversationId = randomUUID(), secondId = randomUUID(), groupId = randomUUID();
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Native DM control-plane fixture", email: id + "@example.test" })) });
  await db.session.createMany({ data: [
    [a, alice.sessionId], [b, bob.sessionId], [c, outsider.sessionId], [a, extraSession], [a, expiredSession],
  ].map(([userId, id]) => ({
    id: id!, userId: userId!, token: randomUUID(), createdAt: new Date(),
    expiresAt: new Date(Date.now() + (id === expiredSession ? -1000 : 3600000)),
  })) });
  await db.nativeMlsIdentity.createMany({ data: [alice, bob, outsider].map(d => ({ ownerId: d.ownerId, accountUuid: d.accountUuid })) });
  await db.nativeMlsDevice.createMany({ data: [alice, bob, outsider, extra].map(d => ({
    id: d.deviceId, ownerId: d.ownerId, bindingPublicKey: d.bindingPublicKey, claimedMlsPublicKey: d.mlsPublicKey,
  })) });
  for (const [id, members, type] of [
    [conversationId, [a, b], "dm"], [secondId, [a, b], "dm"], [groupId, [a, b, c], "group"],
  ] as const) {
    await db.conversation.create({ data: { id, type, createdById: a, participants: {
      create: members.map(userId => ({ userId, role: userId === a ? "owner" : "member", status: "active" })),
    } } });
  }
  const ordinary = await db.message.create({ data: { conversationId, senderId: a, content: "Ordinary fixture stays unchanged" } });
  const actors = [alice, bob, outsider, { ...alice, sessionId: extraSession }, { ...alice, sessionId: expiredSession }, null] as const;
  const apps = actors.map(() => Fastify());
  for (const [i, app] of apps.entries()) {
    const owner = actors[i];
    registerNativeMlsDmPilot(app, { db, origin, redis: null, session: async () => owner ? { userId: owner.ownerId, sessionId: owner.sessionId } : null });
  }
  const [appA, appB, appC, appOtherSession, appExpired, appGuest] = apps as [typeof apps[number], typeof apps[number], typeof apps[number], typeof apps[number], typeof apps[number], typeof apps[number]];
  t.after(async () => {
    await Promise.all(apps.map(app => app.close()));
    await db.conversation.deleteMany({ where: { id: { in: [conversationId, secondId, groupId] } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  const api = (app: typeof appA, route: "challenge" | "execute", payload: object, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: prefix + route, payload, headers: { origin, "content-type": "application/json", ...headers } });
  function input(device: FixtureDevice, action: Action, payload: object, conv = conversationId) {
    const encoded = JSON.stringify(payload);
    return { expectedOwnerId: device.ownerId, deviceId: device.deviceId, conversationId: conv, action, payloadDigest: hash(encoded) };
  }
  async function signed(app: typeof appA, device: FixtureDevice, action: Action, payload: object, conv = conversationId) {
    const request = input(device, action, payload, conv);
    const started = await api(app, "challenge", request);
    assert.equal(started.statusCode, 200, action + " challenge: " + started.body);
    assert.equal(started.headers["cache-control"], "private, no-store");
    const offer = started.json();
    assert.equal(offer.origin, origin);
    assert.equal(offer.expectedOwnerId, device.ownerId);
    assert.equal(offer.deviceId, device.deviceId);
    assert.equal(offer.conversationId, conv);
    assert.equal(offer.action, action);
    assert.equal(offer.payloadDigest, request.payloadDigest);
    const transcript = JSON.stringify(["incommon:native-mls-operation:v1", action, origin, device.ownerId,
      offer.challengeId, device.deviceId, conv, offer.expiresAt, request.payloadDigest]);
    return { ...request, challengeId: offer.challengeId, signature: await device.sign(transcript), payload: JSON.stringify(payload) };
  }
  async function call(app: typeof appA, device: FixtureDevice, action: Action, payload: object, expected = 200, conv = conversationId) {
    const request = await signed(app, device, action, payload, conv);
    const result = await api(app, "execute", request);
    assert.equal(result.statusCode, expected, action + ": " + result.body);
    assert.equal(result.headers["cache-control"], "private, no-store");
    // A semantic rejection rolls back the one-shot proof consumption. Keep
    // this fixture below the separate outstanding-challenge abuse budget.
    if (expected !== 200) await db.nativeMlsOperationChallenge.deleteMany({ where: { id: request.challengeId } });
    return result.json();
  }

  const basic = input(alice, "status", {});
  assert.equal((await api(appGuest, "challenge", basic)).statusCode, 401);
  assert.equal((await api(appA, "challenge", basic, { origin: "https://other.invalid" })).statusCode, 403);
  assert.equal((await api(appA, "challenge", basic, { authorization: "Bearer forbidden" })).statusCode, 403);
  assert.equal((await api(appB, "challenge", basic)).statusCode, 403);
  assert.equal((await api(appExpired, "challenge", basic)).statusCode, 401);
  assert.equal((await api(appC, "challenge", input(outsider, "status", {}))).statusCode, 404);
  assert.equal((await api(appA, "challenge", { ...basic, deviceId: bob.deviceId })).statusCode, 404);
  assert.equal((await api(appA, "challenge", input(alice, "status", {}, groupId))).statusCode, 404);

  // The key possession proof binds the cookie session, digest, action, device,
  // conversation and origin. Replay cannot execute a consumed challenge again.
  const oneShot = await signed(appA, alice, "status", {});
  assert.equal((await api(appOtherSession, "execute", oneShot)).statusCode, 409);
  assert.equal((await api(appA, "execute", { ...oneShot, payload: '{"changed":true}' })).statusCode, 409);
  assert.equal((await api(appA, "execute", { ...oneShot, action: "request" })).statusCode, 409);
  assert.equal((await api(appA, "execute", { ...oneShot, conversationId: secondId })).statusCode, 409);
  assert.equal((await api(appA, "execute", { ...oneShot, signature: await bob.sign("wrong proof") })).statusCode, 409);
  const unrequested = await api(appA, "execute", oneShot);
  assert.equal(unrequested.statusCode, 200);
  assert.equal(unrequested.json().state, "unrequested");
  assert.deepEqual(unrequested.json().peerDevices.map((d: { deviceId: string }) => d.deviceId), [bob.deviceId]);
  assert.equal((await api(appA, "execute", oneShot)).statusCode, 409);
  await call(appA, alice, "request", { peerDeviceId: outsider.deviceId }, 404);

  const opened = await call(appA, alice, "request", { peerDeviceId: bob.deviceId });
  assert.equal(opened.state, "pending");
  assert.equal(opened.epoch, 0);
  assert.equal(opened.generation, 1);
  assert.equal(opened.coordinatorDeviceId, alice.deviceId);
  assert.deepEqual(opened.roster.map((d: { deviceId: string }) => d.deviceId).sort(), [alice.deviceId, bob.deviceId].sort());
  const approval = { generation: 1, rosterHash: opened.rosterHash as string };
  const confirmation = { ...approval, epoch: 1 };
  await call(appA, extra, "status", {}, 404);
  await call(appA, alice, "consent", { ...approval, rosterHash: hash("wrong roster") }, 409);
  const aConsent = await call(appA, alice, "consent", approval);
  assert.deepEqual(aConsent.consentedDeviceIds, [alice.deviceId]);
  const bytes = opaque();
  async function packageSignature(device: FixtureDevice, conv: string, g: string, rosterHash: string, encoded: string) {
    return device.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v1", origin, device.ownerId, device.accountUuid,
      device.deviceId, device.bindingPublicKey, device.mlsPublicKey, conv, g, 1, rosterHash, encoded]));
  }
  const pkg = { generation: 1, bytes, signature: await packageSignature(bob, conversationId, opened.groupId, approval.rosterHash, bytes) };
  await call(appB, bob, "publishPackage", pkg, 409);
  const bundle = { generation: 1, receipt: randomUUID(), bytes: opaque(), welcome: opaque() };
  await call(appA, alice, "commit", bundle, 409);
  const both = await call(appB, bob, "consent", approval);
  assert.deepEqual(both.consentedDeviceIds.sort(), [alice.deviceId, bob.deviceId].sort());
  assert.equal(both.approvals.length, 2);
  await call(appA, alice, "publishPackage", pkg, 409);
  await call(appB, bob, "publishPackage", { ...pkg, signature: await alice.sign("unrelated package") }, 409);
  assert.deepEqual(await call(appB, bob, "publishPackage", pkg), { published: true });
  assert.deepEqual(await call(appB, bob, "publishPackage", pkg), { published: true });
  const changedPackage = opaque();
  await call(appB, bob, "publishPackage", { generation: 1, bytes: changedPackage,
    signature: await packageSignature(bob, conversationId, opened.groupId, approval.rosterHash, changedPackage) }, 409);
  await call(appA, alice, "commit", bundle, 409);
  await call(appB, bob, "claimPackage", { generation: 1 }, 409);
  const digest = hash(Buffer.from(pkg.bytes, "base64url"));
  const pendingPackage = await db.nativeMlsDmPackage.findUniqueOrThrow({ where: { digest } });
  // An expired pending package is never re-published or claimable. Restore
  // the synthetic fixture's original TTL for the remaining valid flow.
  await db.nativeMlsDmPackage.update({ where: { digest }, data: { expiresAt: new Date(Date.now() - 1) } });
  await call(appB, bob, "publishPackage", pkg, 409);
  await call(appA, alice, "claimPackage", { generation: 1 }, 409);
  await db.nativeMlsDmPackage.update({ where: { digest }, data: { expiresAt: pendingPackage.expiresAt } });
  assert.deepEqual(await call(appA, alice, "claimPackage", { generation: 1 }), { bytes: pkg.bytes, signature: pkg.signature });
  assert.deepEqual(await call(appA, alice, "claimPackage", { generation: 1 }), { bytes: pkg.bytes, signature: pkg.signature });
  await call(appB, bob, "commit", bundle, 409);
  assert.deepEqual(await call(appA, alice, "commit", bundle), { seq: 1 });
  assert.deepEqual(await call(appA, alice, "commit", bundle), { seq: 1 });

  // Simulate a lost package publication response. A peer can retry the
  // exact immutable publication after the coordinator commits; it must not
  // create a new KeyPackage, change any row, renew expiry, or make it claimable.
  const published = await db.nativeMlsDmPackage.findUniqueOrThrow({ where: { digest: hash(Buffer.from(pkg.bytes, "base64url")) } });
  assert.ok(published.claimedAt);
  assert.deepEqual(await call(appB, bob, "publishPackage", pkg), { published: true });
  assert.deepEqual(await db.nativeMlsDmPackage.findUniqueOrThrow({ where: { digest: published.digest } }), published);
  await call(appA, alice, "publishPackage", pkg, 409);
  await call(appA, alice, "claimPackage", { generation: 1 }, 409);
  const substitute = { generation: 1, bytes: changedPackage,
    signature: await packageSignature(bob, conversationId, opened.groupId, approval.rosterHash, changedPackage) };
  await call(appB, bob, "publishPackage", substitute, 409);
  // Re-signing identical bytes with a different signature is not an exact retry.
  const differentSignature = await packageSignature(bob, conversationId, opened.groupId, approval.rosterHash, pkg.bytes);
  assert.notEqual(differentSignature, pkg.signature);
  await call(appB, bob, "publishPackage", { ...pkg, signature: differentSignature }, 409);
  // Shorten the fixture's expiry to model the original ACK being delayed
  // beyond package TTL. Preserve the prior successful claim ordering.
  const historical = await db.nativeMlsDmPackage.update({ where: { digest: published.digest },
    data: { expiresAt: new Date(published.claimedAt.getTime() + 1) } });
  assert.ok(historical.expiresAt < new Date());
  assert.deepEqual(await call(appB, bob, "publishPackage", pkg), { published: true });
  assert.deepEqual(await db.nativeMlsDmPackage.findUniqueOrThrow({ where: { digest: published.digest } }), historical);
  await call(appA, alice, "claimPackage", { generation: 1 }, 409);

  const waiting = await call(appA, alice, "status", {});
  assert.equal(waiting.state, "quarantined");
  assert.equal(waiting.epoch, 1);
  await call(appA, extra, "read", { generation: 1, after: 0 }, 404);
  const own = (await call(appA, alice, "read", { generation: 1, after: 0 })).events;
  const peer = (await call(appB, bob, "read", { generation: 1, after: 0 })).events;
  assert.equal(own.length, 1);
  assert.equal(own[0].kind, "commit");
  assert.equal(own[0].bytes, bundle.bytes);
  assert.equal(own[0].welcome, null);
  assert.equal(peer[0].welcome, bundle.welcome);

  const message = { generation: 1, receipt: randomUUID(), bytes: opaque() };
  await call(appA, alice, "send", message, 409);
  const firstConfirm = await call(appA, alice, "confirm", confirmation);
  assert.equal(firstConfirm.state, "quarantined");
  await call(appB, bob, "send", message, 409);
  await call(appB, bob, "confirm", { ...confirmation, rosterHash: hash("wrong final roster") }, 409);
  const active = await call(appB, bob, "confirm", confirmation);
  assert.equal(active.state, "active");
  assert.deepEqual(active.confirmedDeviceIds.sort(), [alice.deviceId, bob.deviceId].sort());
  assert.deepEqual(await call(appB, bob, "publishPackage", pkg), { published: true });
  assert.deepEqual(await db.nativeMlsDmPackage.findUniqueOrThrow({ where: { digest: published.digest } }), historical);
  await call(appB, bob, "publishPackage", substitute, 409);
  await call(appA, alice, "claimPackage", { generation: 1 }, 409);
  const [attempt1, attempt2] = await Promise.all([signed(appA, alice, "send", message), signed(appA, alice, "send", message)]);
  const parallel = await Promise.all([api(appA, "execute", attempt1), api(appA, "execute", attempt2)]);
  for (const result of parallel) { assert.equal(result.statusCode, 200); assert.deepEqual(result.json(), { seq: 2 }); }
  assert.equal(await db.nativeMlsDmEnvelope.count({ where: { conversationId } }), 2);
  await call(appA, alice, "send", { ...message, bytes: opaque() }, 409);
  const replyMessage = { generation: 1, receipt: randomUUID(), bytes: opaque() };
  assert.deepEqual(await call(appB, bob, "send", replyMessage), { seq: 3 });
  const events = (await call(appB, bob, "read", { generation: 1, after: 1 })).events;
  assert.deepEqual(events.map((event: { seq: number; bytes: string }) => [event.seq, event.bytes]), [[2, message.bytes], [3, replyMessage.bytes]]);
  assert.ok(events.every((event: { welcome: string | null }) => event.welcome === null));
  assert.deepEqual(await db.message.findMany({ where: { conversationId }, select: { id: true, content: true } }), [{ id: ordinary.id, content: ordinary.content }]);
  assert.equal((await db.conversation.findUniqueOrThrow({ where: { id: conversationId } })).plaintextWritesClosed, false);

  // A block invalidates the generation permanently, even after unblocking.
  const preBlock = await signed(appA, alice, "send", { generation: 1, receipt: randomUUID(), bytes: opaque() });
  await db.blockedUser.create({ data: { blockerId: b, blockedId: a } });
  assert.equal((await db.nativeMlsDmGeneration.findUniqueOrThrow({ where: { conversationId } })).state, "invalidated");
  assert.equal((await api(appA, "execute", preBlock)).statusCode, 404);
  assert.equal((await api(appA, "challenge", input(alice, "read", { generation: 1, after: 0 }))).statusCode, 404);
  await db.blockedUser.deleteMany({ where: { blockerId: b, blockedId: a } });
  assert.equal((await call(appA, alice, "status", {})).state, "invalidated");
  await call(appA, alice, "read", { generation: 1, after: 0 }, 404);
  await call(appB, bob, "publishPackage", pkg, 404);
  await assert.rejects(db.nativeMlsDmGeneration.update({ where: { conversationId }, data: { state: "active" } }));

  // The same package bytes cannot be transplanted to a new group, even after
  // a correctly signed new transcript. A lost device cannot use an old proof.
  const other = await call(appA, alice, "request", { peerDeviceId: bob.deviceId }, 200, secondId);
  const otherConsent = { generation: 1, rosterHash: other.rosterHash as string };
  await call(appA, alice, "consent", otherConsent, 200, secondId);
  await call(appB, bob, "consent", otherConsent, 200, secondId);
  await call(appB, bob, "publishPackage", pkg, 409, secondId);
  const resigned = { ...pkg, signature: await packageSignature(bob, secondId, other.groupId, otherConsent.rosterHash, pkg.bytes) };
  await call(appB, bob, "publishPackage", resigned, 409, secondId);
  assert.equal(await db.nativeMlsDmPackage.count({ where: { conversationId: secondId } }), 0);
  const beforeRevoke = await signed(appB, bob, "status", {}, secondId);
  await db.nativeMlsDevice.update({ where: { id: bob.deviceId }, data: { revokedAt: new Date() } });
  assert.equal((await db.nativeMlsDmGeneration.findUniqueOrThrow({ where: { conversationId: secondId } })).state, "invalidated");
  assert.equal((await api(appB, "execute", beforeRevoke)).statusCode, 404);
  assert.equal((await call(appA, alice, "status", {}, 200, secondId)).state, "invalidated");
  assert.equal(await db.nativeMlsDmEnvelope.count({ where: { conversationId } }), 3);
});
