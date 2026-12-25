// Real V2 native MLS generation restart acceptance. Synthetic local accounts only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
for (const key of ["CI", "E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT"]) assert.equal(env[key], "true");
assert.equal(env.NODE_ENV, "test");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for (const value of [api, web, dbUrl]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN, web);
assert.equal(dbUrl.pathname, "/blabber_test");
assert.equal(dbUrl.username, "blabber");
assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const browser = await chromium.launch({ headless: true, ...(env.NATIVE_MLS_CHROMIUM_PATH ? { executablePath: env.NATIVE_MLS_CHROMIUM_PATH } : {}), args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox"] });
const suffix = randomBytes(4).toString("hex");
const oldText = "Native generation one synthetic content " + suffix;
const newText = "Native generation two synthetic content " + suffix;
const replyText = "Native generation two reply " + suffix;
const canaries = [oldText, newText, replyText];
const executions = [], requests = [], unexpected = [], rejectedStatuses = [];
let lostRestartAck = false, lostSendAck = false, sdkModulePath;
const prefix = "/api/secure-messages/mls/conversation-v2/";
const devicePrefix = "/api/secure-messages/mls/device/";
const blank = web + "/native-mls-browser-acceptance.local.html";

async function makeAccount(label) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const deviceRequests = [];
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), body = request.postData() ?? "";
    if (![web, api].includes(url.origin)) { unexpected.push(url.origin); return route.abort(); }
    requests.push({ containsCanary: canaries.some(text => body.includes(text) || request.url().includes(encodeURIComponent(text))) });
    if (url.origin === web && url.pathname.endsWith("/corecrypto.js")) sdkModulePath = url.pathname + url.search;
    if (url.origin === api && request.method() === "POST" && url.pathname.startsWith(devicePrefix)) deviceRequests.push(Date.now());
    if (url.origin === api && request.method() === "POST" && url.pathname === prefix + "execute") {
      const operation = JSON.parse(body), payload = JSON.parse(operation.payload);
      executions.push({ label, operation, payload });
      const dropRestart = operation.action === "request" && payload.previous?.generation === 1 && !lostRestartAck;
      const dropFirstNewSend = operation.action === "send" && payload.generation === 2 && !lostSendAck;
      if (dropRestart || dropFirstNewSend) {
        // Commit the genuine authenticated request on the real API, then lose only its response.
        const response = await route.fetch({ maxRedirects: 0 });
        assert.equal(response.status(), 200, "the interrupted operation was accepted by the actual server");
        const result = await response.json();
        if (dropRestart) { assert.equal(result.generation, 2); lostRestartAck = true; }
        else { assert.equal(result.seq, 2); lostSendAck = true; }
        return route.abort("connectionreset");
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === api && url.pathname.startsWith("/api/secure-messages/mls/") && response.status() >= 400) rejectedStatuses.push({ path: url.pathname, status: response.status() });
  });
  await page.goto(blank);
  assert.equal(await page.evaluate(() => location.origin), web);
  const account = await page.evaluate(async ({ api, label, suffix }) => {
    const response = await fetch(api + "/api/auth/sign-up/email", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Generation " + label, email: label + "-" + suffix + "@example.test", username: label + "_" + suffix, password: "Disposable-native-generation-test1234" }) });
    const body = await response.json();
    if (!response.ok || !body.user?.id) throw Error("Disposable signup failed: " + response.status);
    return { ownerId: body.user.id };
  }, { api, label, suffix });
  return { ...account, label, page, context, deviceRequests };
}
async function pace(account) {
  // Honor the real device PoP rate limit; do not weaken the server quota for this test.
  const recent = account.deviceRequests.filter(t => t > Date.now() - 60_000);
  if (recent.length >= 26) { console.log("Waiting for the local device proof rate budget to refill."); await delay(Math.max(0, recent[0] + 61_000 - Date.now())); }
}
async function call(account, conversationId, action) {
  await pace(account);
  try { return await account.page.evaluate(async ({ ownerId, conversationId, action }) => {
    const { nativeDm } = await import("/src/lib/e2ee/native-dm.ts");
    return nativeDm(ownerId, conversationId, action);
  }, { ownerId: account.ownerId, conversationId, action }); }
  catch (error) { throw new Error("Native generation browser " + action.kind + " failed: " + String(error?.message ?? error).slice(0, 350) + ", last rejected statuses " + JSON.stringify(rejectedStatuses.slice(-3))); }
}
async function dm(account, peerId) {
  return account.page.evaluate(async ({ api, peerId }) => {
    const response = await fetch(api + "/trpc/chat.createDm", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: peerId }) });
    const data = await response.json();
    if (!response.ok || typeof data.result?.data?.conversationId !== "string") throw Error("Local DM create failed: " + response.status);
    return data.result.data;
  }, { api, peerId });
}
function snapshotHead(snapshot) { return snapshot.status.restartFrom; }
function selected(snapshot, peerDeviceId) { return snapshot.peers.find(p => p.record.deviceId === peerDeviceId); }
function scopeOf(head) { return { generation: head.generation, groupId: head.groupId, rosterHash: head.rosterHash }; }
function texts(snapshot) { return snapshot.messages.map(message => message.text); }
function mustReject(result, description) { assert.ok([400, 403, 404, 409].includes(result.status), description + ": status " + result.status); }
function latestExecution(label, action, generation) {
  const match = executions.findLast(item => item.label === label && item.operation.action === action && (generation === undefined || item.payload.generation === generation));
  assert.ok(match, "expected captured genuine " + action + " operation"); return match;
}
async function signed(account, conversationId, operations) {
  await pace(account);
  // Use the real browser device's existing nonexportable key via its supported operation interface.
  // This is test-only: do not copy/export private keys, forge proofs, or weaken the backend.
  return account.page.evaluate(async ({ api, ownerId, conversationId, operations }) => {
    const { withNativeDevice, base64url } = await import("/src/lib/e2ee/native-dm-device.mjs");
    const request = async (path, body) => {
      const response = await fetch(api + path, { method: "POST", credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    async function deviceOperation(path, body) { const result = await request("/api/secure-messages/mls/device/" + path, body); if (result.status !== 200) throw Error("Device proof failed: " + result.status); return result.body; }
    return withNativeDevice({ mode: "check", ownerId, challenge: body => deviceOperation("challenge", body), complete: body => deviceOperation("complete", body) }, async device => {
      const result = [];
      for (const item of operations) {
        const raw = typeof item.payload === "string" ? item.payload : JSON.stringify(item.payload);
        const payloadDigest = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw))));
        const version = item.version ?? 2;
        const base = "/api/secure-messages/mls/conversation" + (version === 2 ? "-v2" : "") + "/";
        const selectors = { expectedOwnerId: ownerId, deviceId: device.identity.deviceId, conversationId, action: item.action, payloadDigest };
        const offer = await request(base + "challenge", selectors);
        if (offer.status !== 200) { result.push(offer); continue; }
        const signature = await device.signOperation(offer.body, item.action, conversationId, payloadDigest, version);
        const execute = { ...selectors, challengeId: offer.body.challengeId, signature, payload: raw };
        if (item.prepareOnly) result.push({ status: 200, execute, path: base + "execute" });
        else result.push(await request(base + "execute", execute));
      }
      return result;
    });
  }, { api, ownerId: account.ownerId, conversationId, operations });
}
async function replay(account, path, body) {
  return account.page.evaluate(async ({ api, path, body }) => {
    const response = await fetch(api + path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }, { api, path, body });
}
async function active(a, b, conversationId, A, B) {
  for (let count = 0; count < 8; count++) {
    B = await call(b, conversationId, { kind: "refresh" });
    A = await call(a, conversationId, { kind: "refresh" });
    if (A.status.state === "active" && B.status.state === "active" && A.canSend && B.canSend) break;
  }
  assert.equal(A.status.state, "active"); assert.equal(B.status.state, "active");
  assert.ok(A.canSend && B.canSend && A.locallyVerified && B.locallyVerified);
  assert.deepEqual(snapshotHead(A), snapshotHead(B));
  return [A, B];
}
async function oldGroupCannotDecrypt(account, oldHead, newCiphertext) {
  await pace(account);
  assert.ok(sdkModulePath, "actual Vite-resolved Wire SDK module path captured");
  return account.page.evaluate(async ({ api, ownerId, groupId, bytes, sdkModulePath }) => {
    const { withNativeDevice, decodeBytes } = await import("/src/lib/e2ee/native-dm-device.mjs");
    const Wire = await import(sdkModulePath);
    async function request(path, body) {
      const response = await fetch(api + "/api/secure-messages/mls/device/" + path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw Error("Device proof failed: " + response.status); return response.json();
    }
    return withNativeDevice({ mode: "check", ownerId, challenge: body => request("challenge", body), complete: body => request("complete", body) }, async device => {
      const id = await Wire.ConversationId.create(new TextEncoder().encode(groupId));
      if (!(await device.engine.conversationExists(id))) return "old group absent";
      try { await device.engine.transaction(ctx => ctx.decryptMessage(id, decodeBytes(bytes))); return "unexpected decryption"; }
      catch { return "old group rejected new ciphertext"; }
    });
  }, { api, ownerId: account.ownerId, groupId: oldHead.groupId, bytes: newCiphertext, sdkModulePath });
}

try {
  const a = await makeAccount("generationa"), b = await makeAccount("generationb");
  const thread = await dm(a, b.ownerId), conversationId = thread.conversationId;
  assert.equal(thread.requestPending, false); assert.equal((await dm(b, a.ownerId)).conversationId, conversationId);
  let A = await call(a, conversationId, { kind: "enroll" }), B = await call(b, conversationId, { kind: "enroll" });
  assert.notEqual(A.fingerprint, B.fingerprint);
  const peerA = A.self, peerB = B.self, fingerprintA = A.fingerprint, fingerprintB = B.fingerprint;
  A = await call(a, conversationId, { kind: "refresh" });
  assert.equal(snapshotHead(A), null); assert.equal(selected(A, peerB.deviceId)?.fingerprint, fingerprintB);
  A = await call(a, conversationId, { kind: "request", peerDeviceId: peerB.deviceId, fingerprint: fingerprintB, expectedHead: null });
  assert.equal(A.status.state, "pending"); assert.equal(A.status.generation, 1); assert.equal(A.canSend, false);
  const head1 = snapshotHead(A); assert.equal(head1.generation, 1); assert.equal(A.status.previous, null);
  B = await call(b, conversationId, { kind: "refresh" });
  assert.equal(selected(B, peerA.deviceId)?.fingerprint, fingerprintA);
  B = await call(b, conversationId, { kind: "consent", peerDeviceId: peerA.deviceId, fingerprint: fingerprintA, expectedHead: head1 });
  assert.equal(B.canSend, false);
  A = await call(a, conversationId, { kind: "consent", peerDeviceId: peerB.deviceId, fingerprint: fingerprintB, expectedHead: head1 });
  [A, B] = await active(a, b, conversationId, A, B);
  A = await call(a, conversationId, { kind: "send", text: oldText, expectedHead: head1 });
  B = await call(b, conversationId, { kind: "refresh" });
  assert.deepEqual(texts(A), [oldText]); assert.deepEqual(texts(B), [oldText]);
  const oldSend = latestExecution(a.label, "send", 1), oldConsent = latestExecution(a.label, "consent", 1), oldPackage = latestExecution(b.label, "publishPackage", 1);
  console.log("Generation one text decrypted by both independent devices.");
  const oldEvents = await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId, generation: 1 }, orderBy: { seq: "asc" } });
  assert.deepEqual(oldEvents.map(event => event.kind), ["commit", "application"]);
  const [sendRetry, heldRead] = await signed(a, conversationId, [
    { action: "send", payload: oldSend.operation.payload },
    { action: "read", payload: { ...scopeOf(head1), after: 0 }, prepareOnly: true },
  ]);
  assert.equal(sendRetry.status, 200); assert.equal(sendRetry.body.seq, 2); assert.equal(heldRead.status, 200);
  assert.deepEqual(await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId, generation: 1 }, orderBy: { seq: "asc" } }), oldEvents, "exact same-generation receipt retry did not append an event");

  // Refuse restart with the wrong independently compared device fingerprint without changing the old head.
  await assert.rejects(call(a, conversationId, { kind: "request", peerDeviceId: peerB.deviceId, fingerprint: "A".repeat(43), expectedHead: head1 }));
  A = await call(a, conversationId, { kind: "refresh" });
  assert.deepEqual(snapshotHead(A), head1); assert.deepEqual(texts(A), [oldText]);

  // Deliberately lose the successfully accepted restart response. The actual
  // client must reconcile its persisted intent on reload, never invent a third generation.
  A = await call(a, conversationId, { kind: "request", peerDeviceId: peerB.deviceId, fingerprint: fingerprintB, expectedHead: head1 });
  assert.ok(lostRestartAck);
  assert.equal(A.canSend, false); assert.deepEqual(texts(A), []); assert.equal(A.transitionPending, true);
  const restartExecution = latestExecution(a.label, "request");
  assert.deepEqual(restartExecution.payload.previous, head1);
  await a.page.reload();
  A = await call(a, conversationId, { kind: "refresh" });
  B = await call(b, conversationId, { kind: "refresh" });
  const head2 = snapshotHead(A);
  assert.deepEqual(head2, snapshotHead(B)); assert.equal(head2.generation, 2);
  console.log("Fresh restart reconciled after a deliberately lost successful acknowledgement.");
  assert.notEqual(head2.groupId, head1.groupId); assert.notEqual(head2.rosterHash, head1.rosterHash);
  assert.deepEqual(A.status.previous, head1); assert.deepEqual(B.status.previous, head1);
  assert.equal(A.status.transitionReceipt, restartExecution.payload.receipt);
  const restartRetries = executions.filter(event => event.label === a.label && event.operation.action === "request" && event.payload.receipt === restartExecution.payload.receipt);
  // A verified status can reconcile the lost ACK without retransmission. If
  // the client retries instead, it must reuse the exact durable request.
  assert.ok([1, 2].includes(restartRetries.length));
  if (restartRetries.length === 2) assert.equal(restartRetries[0].operation.payload, restartRetries[1].operation.payload);
  assert.equal(A.transitionPending, false);
  for (const value of [A, B]) { assert.equal(value.status.state, "pending"); assert.equal(value.canSend, false); assert.deepEqual(value.status.consentedDeviceIds, []); assert.deepEqual(texts(value), []); }
  assert.equal(await db.nativeMlsDmV2Generation.count({ where: { conversationId } }), 2);
  await assert.rejects(call(a, conversationId, { kind: "send", text: newText, expectedHead: head1 }));
  mustReject(await replay(a, heldRead.path, heldRead.execute), "old still-unused signed read proof is refused after retirement");
  mustReject(await replay(a, prefix + "execute", oldSend.operation), "spent old application proof is refused");
  const [exactRestartRetry, differentRestart, staleRead, staleSend, staleConsent, staleV1] = await signed(a, conversationId, [
    { action: "request", payload: restartExecution.operation.payload },
    { action: "request", payload: { ...restartExecution.payload, receipt: randomUUID() } },
    { action: "read", payload: { ...scopeOf(head1), after: 0 } },
    { action: "send", payload: oldSend.operation.payload },
    { action: "consent", payload: oldConsent.operation.payload },
    { action: "status", payload: {}, version: 1 },
  ]);
  assert.equal(exactRestartRetry.status, 200); assert.deepEqual(exactRestartRetry.body.restartFrom, head2);
  for (const [result, description] of [[differentRestart, "different receipt with stale parent"], [staleRead, "freshly signed old read"], [staleSend, "freshly signed old ciphertext"], [staleConsent, "freshly signed old consent"], [staleV1, "old V1 route after V2 allocation"]]) mustReject(result, description);
  assert.equal(await db.nativeMlsDmV2Generation.count({ where: { conversationId } }), 2, "idempotent restart and stale-parent attack did not allocate another generation");

  // Both devices must independently consent again; the old cryptographic
  // consent records cannot be reused, even with a fresh binding-key proof.
  B = await call(b, conversationId, { kind: "consent", peerDeviceId: peerA.deviceId, fingerprint: fingerprintA, expectedHead: head2 });
  assert.equal(B.canSend, false); assert.deepEqual(texts(B), []);
  A = await call(a, conversationId, { kind: "refresh" });
  assert.equal(A.canSend, false); assert.deepEqual(A.status.consentedDeviceIds, [peerB.deviceId]);
  A = await call(a, conversationId, { kind: "consent", peerDeviceId: peerB.deviceId, fingerprint: fingerprintB, expectedHead: head2 });
  [A, B] = await active(a, b, conversationId, A, B);
  assert.deepEqual(texts(A), []); assert.deepEqual(texts(B), []);
  assert.deepEqual(snapshotHead(A), head2);
  assert.equal(await db.nativeMlsDmV2Envelope.count({ where: { conversationId, generation: 2 } }), 1);
  // The retired package may not be used in the new scope, even with an independently authenticated request.
  const [stalePackage] = await signed(b, conversationId, [{ action: "publishPackage", payload: { ...oldPackage.payload, ...scopeOf(head2) } }]);
  mustReject(stalePackage, "old signed KeyPackage cannot be reassigned to the successor");
  await assert.rejects(call(a, conversationId, { kind: "send", text: newText, expectedHead: head1 }), "stale browser UI head must not send into the newly active group");

  // Drop the genuine accepted application send ACK. Reload must reuse the exact
  // durable ciphertext/receipt, not regenerate a ratchet message or send plaintext.
  await assert.rejects(call(a, conversationId, { kind: "send", text: newText, expectedHead: head2 }));
  assert.ok(lostSendAck);
  const acceptedNew = latestExecution(a.label, "send", 2);
  const receivedNew = await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId, generation: 2 }, orderBy: { seq: "asc" } });
  assert.deepEqual(receivedNew.map(event => event.kind), ["commit", "application"]);
  const keyBoundary = await oldGroupCannotDecrypt(b, head1, receivedNew[1].bytes);
  assert.ok(["old group absent", "old group rejected new ciphertext"].includes(keyBoundary), "old group does not decrypt the genuine new-generation message");
  console.log("Cryptographic boundary: " + keyBoundary);
  await a.page.reload(); A = await call(a, conversationId, { kind: "refresh" });
  B = await call(b, conversationId, { kind: "refresh" });
  const matchingRetries = executions.filter(event => event.label === a.label && event.operation.action === "send" && event.payload.generation === 2 && event.payload.receipt === acceptedNew.payload.receipt);
  assert.equal(matchingRetries.length, 2); assert.equal(matchingRetries[0].operation.payload, matchingRetries[1].operation.payload);
  assert.deepEqual(await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId, generation: 2 }, orderBy: { seq: "asc" } }), receivedNew, "lost application ACK did not duplicate the original event");
  assert.deepEqual(texts(A), [newText]); assert.deepEqual(texts(B), [newText]);
  const [crossGenerationReceipt] = await signed(a, conversationId, [{ action: "send", payload: { ...acceptedNew.payload, receipt: oldSend.payload.receipt } }]);
  mustReject(crossGenerationReceipt, "the successor cannot reuse the prior generation's message receipt");
  B = await call(b, conversationId, { kind: "send", text: replyText, expectedHead: head2 });
  A = await call(a, conversationId, { kind: "refresh" });
  await b.page.reload(); B = await call(b, conversationId, { kind: "refresh" });
  for (const value of [A, B]) { assert.ok(value.canSend && value.locallyVerified); assert.deepEqual(texts(value), [newText, replyText]); }
  const generations = await db.nativeMlsDmV2Generation.findMany({ where: { conversationId }, orderBy: { generation: "asc" } });
  assert.deepEqual(generations.map(group => group.generation), [1, 2]);
  assert.ok(["retired", "invalidated"].includes(generations[0].state)); assert.equal(generations[1].state, "active");
  assert.deepEqual(await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId, generation: 1 }, orderBy: { seq: "asc" } }), oldEvents, "retired ciphertext record remains immutable and is never imported as successor text");
  const allEvents = await db.nativeMlsDmV2Envelope.findMany({ where: { conversationId }, orderBy: [{ generation: "asc" }, { seq: "asc" }] });
  assert.deepEqual(allEvents.map(event => [event.generation, event.kind]), [[1, "commit"], [1, "application"], [2, "commit"], [2, "application"], [2, "application"]]);
  for (const event of allEvents) for (const opaque of [event.bytes, event.welcome].filter(Boolean)) assert.ok(!canaries.some(text => Buffer.from(opaque, "base64url").includes(Buffer.from(text))), "real opaque envelopes contain no plaintext canary");
  assert.equal(await db.message.count({ where: { conversationId } }), 0, "no ordinary message was created by either encrypted generation");
  assert.ok(!requests.some(request => request.containsCanary), "no outgoing HTTP plaintext canary");
  assert.deepEqual(unexpected, [], "no external browser request");
  console.log("Native MLS generation restart passed: lost restart and send ACKs, exact receipt retry, independent fresh consent, stale group/keys/receipts refused, old history isolated, genuine new two-way encrypted text and reload, ciphertext-only transport.");
} finally { await browser.close(); await db.$disconnect(); }
