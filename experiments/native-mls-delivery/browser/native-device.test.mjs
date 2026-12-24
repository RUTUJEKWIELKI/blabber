// Actual isolated Chromium + Rust/WASM. Test-only synthetic account binding peer comparison.
import assert from "node:assert/strict";
import { createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
const assets = new Map([
  [
    "/native-device.mjs",
    [new URL("native-device.mjs", import.meta.url), "application/javascript"],
  ],
  ...["corecrypto.js", "worker.js", "core_crypto_ffi.wasm"].map((name) => [
    "/wire/" + name,
    [
      new URL(name, import.meta.resolve("@wireapp/core-crypto")),
      name.endsWith(".wasm") ? "application/wasm" : "application/javascript",
    ],
  ]),
]);
const server = createServer(async (req, res) => {
  if (req.url === "/") {
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end("<!doctype html><title>Local MLS identity test</title>");
    return;
  }
  const asset = assets.get(req.url);
  if (!asset) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { "Content-Type": asset[1] })
    .end(await readFile(asset[0]));
});
await new Promise((ok, fail) => {
  server.once("error", fail);
  server.listen(0, "127.0.0.1", ok);
});
const origin = "http://127.0.0.1:" + server.address().port;
const challenges = new Map(),
  enrolled = new Map(),
  accountIds = new Map(),
  externalRequests = [];
let rejectComplete = false,
  alterChallenge = false;
const bindingKey = (bytes) => {
  const raw = Buffer.from(bytes, "base64url");
  assert.equal(raw.length, 65);
  return createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33).toString("base64url"),
    },
    format: "jwk",
  });
};
function challenge(owner, req) {
  assert.equal(req.expectedOwnerId, owner);
  let current = enrolled.get(owner);
  if (req.operation === "enroll") {
    assert.ok(!current);
    const accountUuid = accountIds.get(owner) ?? randomUUID();
    accountIds.set(owner, accountUuid);
    current = {
      accountUuid,
      deviceId: randomBytes(8).toString("hex"),
      bindingPublicKey: req.bindingPublicKey,
    };
  } else {
    assert.ok(current && !current.revoked && req.deviceId === current.deviceId);
  }
  const offer = {
    ...current,
    origin,
    expectedOwnerId: owner,
    operation: req.operation,
    challengeId: randomBytes(32).toString("base64url"),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  delete offer.mlsPublicKey;
  challenges.set(offer.challengeId, offer);
  return alterChallenge ? { ...offer, origin: origin + "/wrong" } : offer;
}
function complete(owner, req) {
  assert.equal(req.expectedOwnerId, owner);
  const offer = challenges.get(req.challengeId);
  assert.ok(
    offer &&
      offer.expectedOwnerId === owner &&
      Date.parse(offer.expiresAt) > Date.now(),
  );
  challenges.delete(req.challengeId);
  const mlsPublicKey =
    offer.operation === "enroll"
      ? req.mlsPublicKey
      : enrolled.get(owner).mlsPublicKey;
  assert.equal(Buffer.from(mlsPublicKey, "base64url").length, 32);
  const parts = [
    "incommon:native-mls-device:v1",
    offer.operation,
    offer.origin,
    owner,
    offer.challengeId,
    offer.deviceId,
    offer.accountUuid,
    offer.expiresAt,
    offer.bindingPublicKey,
    mlsPublicKey,
  ];
  assert.equal(
    verify(
      "sha256",
      Buffer.from(JSON.stringify(parts)),
      { key: bindingKey(offer.bindingPublicKey), dsaEncoding: "ieee-p1363" },
      Buffer.from(req.signature, "base64url"),
    ),
    true,
  );
  if (rejectComplete) throw Error("Ambiguous completion fixture");
  const record = {
    origin,
    expectedOwnerId: owner,
    accountUuid: offer.accountUuid,
    deviceId: offer.deviceId,
    bindingPublicKey: offer.bindingPublicKey,
    mlsPublicKey,
  };
  enrolled.set(owner, record);
  return {
    ...record,
    credentialState: "candidate",
    bindingAuthenticated: true,
  };
}
let browser;
async function open(actor, context) {
  const ctx = context ?? (await browser.newContext());
  if (!context)
    await ctx.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        externalRequests.push(url.origin);
        return route.abort();
      }
      return route.continue();
    });
  const page = await ctx.newPage();
  await page.exposeFunction("challengeFixture", (body) =>
    challenge(actor, body),
  );
  await page.exposeFunction("completeFixture", (body) => complete(actor, body));
  await page.goto(origin);
  return { actor, ctx, page };
}
async function run(client, mode, action, args = {}) {
  return client.page.evaluate(
    async ({ ownerId, mode, action, args }) => {
      const m = await import("/native-device.mjs");
      const Wire = await import("/wire/corecrypto.js");
      const enc = new TextEncoder(),
        dec = new TextDecoder();
      let bundle;
      const transport = {
        async sendCommitBundle(commit) {
          bundle = {
            commit: m.base64url(commit.commit),
            welcome: commit.welcome
              ? m.base64url(await commit.welcome.serialize())
              : null,
          };
        },
        async prepareForTransport() {
          throw Error("No history export");
        },
      };
      const gid = async (text) => Wire.ConversationId.create(enc.encode(text));
      return m
        .withNativeDevice(
          {
            mode,
            ownerId,
            challenge: globalThis.challengeFixture,
            complete: globalThis.completeFixture,
            transport,
          },
          async (device) => {
            switch (action) {
              case "identity":
                return {
                  record: device.identity,
                  fingerprint: await m.peerFingerprint(device.identity),
                };
              case "hold":
                return new Promise((resolve) => {
                  globalThis.releaseFixture = () => resolve(device.identity);
                });
              case "pin":
                return device.pinPeer(args.peer, args.fingerprint);
              case "package":
                return device.signKeyPackage();
              case "maliciousPackage": {
                // Simulate a malicious already-approved device. Same-origin code may *use* its non-extractable binding key.
                // Create a different MLS signing key under the same leaf id and sign its KeyPackage with that trusted binding key.
                // The FFI cannot inspect this leaf before add; actual post-add roster verification must detect it.
                const rec = device.identity;
                const id = await Wire.ClientId.create(
                  await Wire.Uuid.create(rec.accountUuid),
                  await Wire.DeviceId.fromHexString(rec.deviceId),
                  new URL(rec.origin).hostname,
                );
                const memory = await Wire.Database.inMemory();
                const other = await Wire.CoreCrypto.new(memory);
                try {
                  await other.transaction((ctx) => ctx.mlsInit(id, transport));
                  const kp = await other.transaction(async (ctx) =>
                    ctx.generateKeyPackage(
                      await ctx.addCredential(
                        await Wire.Credential.basic(
                          Wire.CipherSuite
                            .Mls128Dhkemx25519Aes128gcmSha256Ed25519,
                          id,
                        ),
                      ),
                      m.NATIVE_KEY_PACKAGE_LIFETIME_MS,
                    ),
                  );
                  const bytes = m.base64url(await kp.serialize());
                  const bindingKey = await new Promise((ok, fail) => {
                    const request = indexedDB.open(
                      "incommon-native-mls-device-v1",
                      1,
                    );
                    request.onerror = fail;
                    request.onsuccess = () => {
                      const vault = request.result;
                      const tx = vault.transaction("devices", "readonly");
                      const read = tx.objectStore("devices").get(ownerId);
                      tx.oncomplete = () => {
                        vault.close();
                        ok(read.result.bindingKey);
                      };
                      tx.onerror = fail;
                    };
                  });
                  const transcript = [
                    "incommon:native-mls-keypackage:v1",
                    rec.origin,
                    rec.expectedOwnerId,
                    rec.accountUuid,
                    rec.deviceId,
                    rec.bindingPublicKey,
                    rec.mlsPublicKey,
                    bytes,
                  ];
                  const signature = m.base64url(
                    new Uint8Array(
                      await crypto.subtle.sign(
                        { name: "ECDSA", hash: "SHA-256" },
                        bindingKey,
                        enc.encode(JSON.stringify(transcript)),
                      ),
                    ),
                  );
                  return { bytes, signature };
                } finally {
                  other.uniffiDestroy();
                  memory.uniffiDestroy();
                }
              }
              case "validate": {
                const packages = await device.verifiedPackages(args.entries);
                return packages.length;
              }
              case "create": {
                const group = await gid(args.group);
                await device.engine.transaction((ctx) =>
                  ctx.createConversation(group, device.credential),
                );
                const verified = await device.verifiedPackages(args.entries);
                await device.engine.transaction((ctx) =>
                  ctx.addClientsToConversation(group, verified),
                );
                await device.engine.transaction((ctx) =>
                  device.assertRoster(
                    ctx,
                    group,
                    args.entries.map((entry) => entry.peer),
                  ),
                );
                return bundle;
              }
              case "join": {
                const group = await gid(args.group);
                const welcome = await Wire.Welcome.create(
                  m.decodeBytes(args.welcome),
                );
                return device.engine.transaction(async (ctx) => {
                  const joined = await ctx.processWelcomeMessage(welcome);
                  if (!(await joined.equals(group)))
                    throw Error("Unexpected group");
                  await device.assertRoster(ctx, group, args.peers);
                  return true;
                });
              }
              case "assert":
                return device.engine.transaction(async (ctx) => {
                  await device.assertRoster(
                    ctx,
                    await gid(args.group),
                    args.peers,
                  );
                  return true;
                });
              case "send":
                return device.engine.transaction(async (ctx) => {
                  const group = await gid(args.group);
                  await device.assertRoster(ctx, group, args.peers);
                  return m.base64url(
                    await ctx.encryptMessage(group, enc.encode(args.content)),
                  );
                });
              case "read":
                return device.engine.transaction(async (ctx) => {
                  const group = await gid(args.group);
                  await device.assertRoster(ctx, group, args.peers);
                  const result = await ctx.decryptMessage(
                    group,
                    m.decodeBytes(args.ciphertext),
                  );
                  if (
                    !Wire.DecryptedMessage.ApplicationMessage.instanceOf(result)
                  )
                    throw Error("Not application");
                  return dec.decode(result.inner.plaintext);
                });
              default:
                throw Error("Unknown action");
            }
          },
        )
        .catch((error) => {
          throw Error(error?.inner?.msg ?? String(error));
        });
    },
    { ownerId: client.actor, mode, action, args },
  );
}
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    headless: true,
  });
  let alice = await open("alice");
  const bob = await open("bob"),
    carol = await open("carol");
  const A = await run(alice, "enroll", "identity"),
    B = await run(bob, "enroll", "identity"),
    C = await run(carol, "enroll", "identity");
  // Reopen the page as a new JS execution. Real OPFS + IDB survive the reload; no new credential.
  await alice.page.reload();
  assert.deepEqual(await run(alice, "check", "identity"), A);
  await assert.rejects(run(alice, "enroll", "identity"), /explicit recovery/);
  const lost = await open("alice");
  await assert.rejects(run(lost, "check", "identity"), /explicit recovery/);
  const tab = await open("alice", alice.ctx),
    hold = run(alice, "check", "hold");
  await alice.page.waitForFunction(
    () => typeof globalThis.releaseFixture === "function",
  );
  await assert.rejects(run(tab, "check", "identity"), /another tab/);
  await alice.page.evaluate(() => globalThis.releaseFixture());
  assert.deepEqual(await hold, A.record);
  // Wire's OPFS worker may retain an access handle until its page is closed.
  await alice.page.close();
  alice = tab;
  assert.deepEqual(await run(alice, "check", "identity"), A);
  alterChallenge = true;
  await assert.rejects(run(alice, "check", "identity"), /scope mismatch/);
  alterChallenge = false;
  const pending = await open("pending");
  rejectComplete = true;
  await assert.rejects(
    run(pending, "enroll", "identity"),
    /Ambiguous completion/,
  );
  rejectComplete = false;
  await assert.rejects(run(pending, "check", "identity"), /explicit recovery/);
  await assert.rejects(run(pending, "enroll", "identity"), /explicit recovery/);
  // Comparison value comes from independent synthetic client state, not the mock directory.
  await assert.rejects(
    run(alice, "check", "pin", { peer: B.record, fingerprint: C.fingerprint }),
    /comparison required/,
  );
  for (const [client, peers] of [
    [alice, [B, C]],
    [bob, [A, C]],
    [carol, [A, B]],
  ])
    for (const peer of peers)
      await run(client, "check", "pin", {
        peer: peer.record,
        fingerprint: peer.fingerprint,
      });
  const signed = await run(bob, "check", "package"),
    signedC = await run(carol, "check", "package");
  // Wire UniFFI Duration is milliseconds. The old 3600 literal expired after
  // ~3.6 seconds; wait beyond it before exercising real add/roster checks.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  assert.equal(
    await run(alice, "check", "validate", {
      entries: [{ peer: B.record, signed }],
    }),
    1,
  );
  await assert.rejects(
    run(alice, "check", "validate", {
      entries: [{ peer: B.record, signed: signedC }],
    }),
    /signature invalid/,
  );
  await assert.rejects(
    run(alice, "check", "validate", {
      entries: [
        { peer: { ...B.record, mlsPublicKey: C.record.mlsPublicKey }, signed },
      ],
    }),
    /Unverified or changed peer key/,
  );
  const malicious = await run(bob, "check", "maliciousPackage");
  assert.equal(
    await run(alice, "check", "validate", {
      entries: [{ peer: B.record, signed: malicious }],
    }),
    1,
  );
  await assert.rejects(
    run(alice, "check", "create", {
      group: randomUUID(),
      entries: [{ peer: B.record, signed: malicious }],
    }),
    /signing credential or roster mismatch/,
  );
  const group = randomUUID(),
    entries = [
      { peer: B.record, signed },
      { peer: C.record, signed: signedC },
    ];
  const bundle = await run(alice, "check", "create", { group, entries });
  assert.ok(bundle.welcome);
  // Withholding one expected leaf fails closed inside the local transaction. Use a valid roster afterwards.
  await assert.rejects(
    run(bob, "check", "join", {
      group,
      welcome: bundle.welcome,
      peers: [A.record],
    }),
    /count mismatch/,
  );
  assert.equal(
    await run(bob, "check", "join", {
      group,
      welcome: bundle.welcome,
      peers: [A.record, C.record],
    }),
    true,
  );
  assert.equal(
    await run(carol, "check", "join", {
      group,
      welcome: bundle.welcome,
      peers: [A.record, B.record],
    }),
    true,
  );
  const content = randomUUID(),
    ciphertext = await run(alice, "check", "send", {
      group,
      peers: [B.record, C.record],
      content,
    });
  assert.equal(
    Buffer.from(ciphertext, "base64url").includes(Buffer.from(content)),
    false,
  );
  await bob.page.reload();
  assert.equal(
    await run(bob, "check", "read", {
      group,
      peers: [A.record, C.record],
      ciphertext,
    }),
    content,
  );
  await assert.rejects(
    run(alice, "check", "assert", { group, peers: [B.record] }),
    /count mismatch/,
  );
  enrolled.get("alice").revoked = true;
  await assert.rejects(run(alice, "check", "identity"));
  assert.deepEqual(externalRequests, []);
  console.log(
    JSON.stringify({
      browser: browser.version(),
      enrolledDevices: 3,
      identityPersistsOnReload: true,
      groupPersistsOnReload: true,
      challengeProofsVerified: true,
      otherTabRejected: true,
      missingDeviceRejected: true,
      pendingEnrollmentRejected: true,
      wrongChallengeRejected: true,
      independentPinRequired: true,
      substitutedPackageRejected: true,
      maliciousApprovedDeviceLeafSubstitutionDetected: true,
      omittedMemberRejected: true,
      revokedDeviceRejected: true,
      externalRequests: 0,
    }),
  );
} finally {
  await browser?.close();
  await new Promise((ok) => server.close(ok));
}
