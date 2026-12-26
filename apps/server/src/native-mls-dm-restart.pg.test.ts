import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";

// Transport-only fixtures, on a disposable local PostgreSQL database. Actual
// Wire/MLS roster and decryption checks belong to the separate browser suite.
const run = process.env.RUN_NATIVE_MLS_DM_RESTART_PG === "1";
const origin = "http://127.0.0.1:38325";
const prefix = "/api/secure-messages/mls/conversation-v2/";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64url");
const opaque = () => randomBytes(48).toString("base64url");
type Action =
  | "status"
  | "request"
  | "consent"
  | "publishPackage"
  | "claimPackage"
  | "commit"
  | "read"
  | "confirm"
  | "send";
type Scope = { generation: number; groupId: string; rosterHash: string };
type Device = Awaited<ReturnType<typeof freshDevice>>;

async function freshDevice(
  ownerId: string,
  accountUuid = randomUUID(),
  sessionId = randomUUID(),
) {
  const keys = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  return {
    ownerId,
    sessionId,
    accountUuid,
    deviceId: randomBytes(8).toString("hex"),
    bindingPublicKey: Buffer.from(
      await webcrypto.subtle.exportKey("raw", keys.publicKey),
    ).toString("base64url"),
    mlsPublicKey: randomBytes(32).toString("base64url"),
    async sign(value: string) {
      return Buffer.from(
        await webcrypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          Buffer.from(value),
        ),
      ).toString("base64url");
    },
  };
}

function scopeOf(status: Scope): Scope {
  return {
    generation: status.generation,
    groupId: status.groupId,
    rosterHash: status.rosterHash,
  };
}
function tuple(device: Device) {
  return [
    origin,
    device.ownerId,
    device.accountUuid,
    device.deviceId,
    device.bindingPublicKey,
    device.mlsPublicKey,
  ];
}
function rosterDigest(
  conversationId: string,
  scope: Scope,
  previous: Scope | null,
  coordinatorDeviceId: string,
  devices: Device[],
) {
  return hash(
    JSON.stringify([
      "incommon:native-mls-dm-roster:v2",
      conversationId,
      scope.generation,
      scope.groupId,
      previous
        ? [previous.generation, previous.groupId, previous.rosterHash]
        : null,
      coordinatorDeviceId,
      [...devices].sort((a, b) => (a.ownerId < b.ownerId ? -1 : 1)).map(tuple),
    ]),
  );
}
async function packageSignature(
  device: Device,
  conversationId: string,
  scope: Scope,
  bytes: string,
) {
  return device.sign(
    JSON.stringify([
      "incommon:native-mls-dm-keypackage:v2",
      ...tuple(device),
      conversationId,
      scope.groupId,
      scope.generation,
      scope.rosterHash,
      bytes,
    ]),
  );
}

test(
  "native MLS v2 restart never resurrects old scopes or transfers old ciphertext, approvals, or packages",
  { skip: !run },
  async (t) => {
    const url = new URL(process.env.DATABASE_URL!);
    assert.equal(process.env.CI, "true");
    assert.equal(process.env.NODE_ENV, "test");
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    assert.equal(url.pathname, "/blabber_test");
    assert.equal(url.username, "blabber");
    assert.ok(
      process.execArgv.some((x) => x.endsWith("/db/test/local-postgres.mjs")),
    );

    const db = createPrismaClient({ DATABASE_URL: url.href });
    const accounts = [randomUUID(), randomUUID(), randomUUID()];
    const a = await freshDevice(accounts[0]!);
    const b = await freshDevice(accounts[1]!);
    const outsider = await freshDevice(accounts[2]!);
    const replacementA = await freshDevice(
      a.ownerId,
      a.accountUuid,
      a.sessionId,
    );
    const replacementB = await freshDevice(
      b.ownerId,
      b.accountUuid,
      b.sessionId,
    );
    const devices = [a, b, outsider, replacementA, replacementB];
    const conversationId = randomUUID(),
      legacyConversationId = randomUUID(),
      deletedLegacyConversationId = randomUUID();
    const conversations = [
      conversationId,
      legacyConversationId,
      deletedLegacyConversationId,
    ];
    const applications = new Map<string, FastifyInstance>();
    t.after(async () => {
      await Promise.all([...applications.values()].map((app) => app.close()));
      await db.conversation.deleteMany({
        where: { id: { in: conversations } },
      });
      await db.user.deleteMany({ where: { id: { in: accounts } } });
      await db.$disconnect();
    });

    await db.user.createMany({
      data: accounts.map((id) => ({
        id,
        name: "Native MLS restart fixture",
        email: id + "@example.test",
      })),
    });
    await db.session.createMany({
      data: [a, b, outsider].map((d) => ({
        id: d.sessionId,
        userId: d.ownerId,
        token: randomUUID(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      })),
    });
    await db.nativeMlsIdentity.createMany({
      data: [a, b, outsider].map((d) => ({
        ownerId: d.ownerId,
        accountUuid: d.accountUuid,
      })),
    });
    await db.nativeMlsDevice.createMany({
      data: devices.map((d) => ({
        id: d.deviceId,
        ownerId: d.ownerId,
        bindingPublicKey: d.bindingPublicKey,
        claimedMlsPublicKey: d.mlsPublicKey,
      })),
    });
    for (const id of conversations) {
      await db.conversation.create({
        data: {
          id,
          type: "dm",
          createdById: a.ownerId,
          participants: {
            create: [a, b].map((d, index) => ({
              userId: d.ownerId,
              role: index ? "member" : "owner",
              status: "active",
            })),
          },
        },
      });
    }
    const ordinary = await db.message.create({
      data: {
        conversationId,
        senderId: a.ownerId,
        content: "Ordinary fixture survives isolated test generation changes",
      },
    });
    for (const d of [a, b, outsider]) {
      const app = Fastify();
      applications.set(d.ownerId, app);
      const options = {
        db,
        origin,
        redis: null,
        session: async () => ({ userId: d.ownerId, sessionId: d.sessionId }),
      };
      registerNativeMlsDmPilot(app, options);
      registerNativeMlsDmV2Pilot(app, options);
    }

    function api(
      device: Device,
      route: "challenge" | "execute",
      payload: object,
      path = prefix,
    ) {
      return applications.get(device.ownerId)!.inject({
        method: "POST",
        url: path + route,
        payload,
        headers: { origin, "content-type": "application/json" },
      });
    }
    function input(
      device: Device,
      action: Action,
      payload: object,
      conv = conversationId,
    ) {
      return {
        expectedOwnerId: device.ownerId,
        deviceId: device.deviceId,
        conversationId: conv,
        action,
        payloadDigest: hash(JSON.stringify(payload)),
      };
    }
    async function signed(
      device: Device,
      action: Action,
      payload: object,
      conv = conversationId,
      signer = device,
    ) {
      const request = input(device, action, payload, conv);
      const started = await api(device, "challenge", request);
      assert.equal(
        started.statusCode,
        200,
        action + " challenge: " + started.body,
      );
      assert.equal(started.headers["cache-control"], "private, no-store");
      const offer = started.json();
      assert.equal(offer.origin, origin);
      assert.equal(offer.expectedOwnerId, device.ownerId);
      assert.equal(offer.deviceId, device.deviceId);
      assert.equal(offer.conversationId, conv);
      assert.equal(offer.action, action);
      assert.equal(offer.payloadDigest, request.payloadDigest);
      const transcript = JSON.stringify([
        "incommon:native-mls-operation:v2",
        action,
        origin,
        device.ownerId,
        offer.challengeId,
        device.deviceId,
        conv,
        offer.expiresAt,
        request.payloadDigest,
      ]);
      return {
        ...request,
        challengeId: offer.challengeId,
        signature: await signer.sign(transcript),
        payload: JSON.stringify(payload),
      };
    }
    async function call(
      device: Device,
      action: Action,
      payload: object,
      expected = 200,
      conv = conversationId,
    ) {
      const request = await signed(device, action, payload, conv);
      const result = await api(device, "execute", request);
      assert.equal(result.statusCode, expected, action + ": " + result.body);
      assert.equal(result.headers["cache-control"], "private, no-store");
      if (expected !== 200) {
        // A semantically rejected transaction may retain its one-shot challenge
        // until expiry. Keep this synthetic fixture below the separate budget.
        await db.nativeMlsDmV2Challenge.deleteMany({
          where: { id: request.challengeId },
        });
      }
      return result.json();
    }
    function request(
      peer: Device,
      previous: Scope | null,
      receipt = randomUUID(),
    ) {
      return { peerDeviceId: peer.deviceId, receipt, previous };
    }
    function assertFresh(
      status: any,
      previous: Scope | null,
      pair: Device[],
      conv = conversationId,
    ) {
      const next = scopeOf(status);
      assert.equal(status.state, "pending");
      assert.equal(next.generation, (previous?.generation ?? 0) + 1);
      assert.match(next.groupId, /^icmls_[a-f0-9]{32}$/);
      if (previous) {
        assert.notEqual(next.groupId, previous.groupId);
        assert.notEqual(next.rosterHash, previous.rosterHash);
      }
      assert.ok(pair.some((d) => d.deviceId === status.coordinatorDeviceId));
      assert.equal(
        next.rosterHash,
        rosterDigest(conv, next, previous, status.coordinatorDeviceId, pair),
      );
      assert.deepEqual(status.restartFrom, next);
      assert.deepEqual(status.previous, previous);
      assert.equal(status.epoch, 0);
      assert.deepEqual(status.consentedDeviceIds, []);
      assert.deepEqual(status.confirmedDeviceIds, []);
      assert.deepEqual(status.approvals, []);
      assert.equal(status.hasPackage, false);
      assert.deepEqual(
        status.roster.map((d: { deviceId: string }) => d.deviceId).sort(),
        pair.map((d) => d.deviceId).sort(),
      );
      return next;
    }
    async function verifyRequestApproval(
      status: any,
      coordinator: Device,
      payload: ReturnType<typeof request>,
      conv = conversationId,
    ) {
      const approval = status.requestApproval;
      assert.equal(approval.deviceId, coordinator.deviceId);
      assert.equal(approval.action, "request");
      assert.equal(approval.payload, JSON.stringify(payload));
      const transcript = JSON.parse(approval.transcript);
      assert.equal(transcript.length, 9);
      assert.equal(transcript[0], "incommon:native-mls-operation:v2");
      assert.equal(transcript[1], "request");
      assert.equal(transcript[2], origin);
      assert.equal(transcript[3], coordinator.ownerId);
      assert.equal(transcript[5], coordinator.deviceId);
      assert.equal(transcript[6], conv);
      assert.equal(transcript[8], hash(approval.payload));
      const key = await webcrypto.subtle.importKey(
        "raw",
        Buffer.from(coordinator.bindingPublicKey, "base64url"),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      assert.ok(
        await webcrypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          Buffer.from(approval.signature, "base64url"),
          Buffer.from(approval.transcript),
        ),
      );
    }
    function legacyScope(conv: string, devices: Device[]): Scope {
      const groupId = "icmls_" + randomBytes(16).toString("hex");
      return {
        generation: 1,
        groupId,
        rosterHash: hash(
          JSON.stringify([
            conv,
            1,
            groupId,
            [...devices]
              .sort((a, b) => (a.ownerId < b.ownerId ? -1 : 1))
              .map(tuple),
          ]),
        ),
      };
    }
    async function activate(
      coordinator: Device,
      peer: Device,
      current: Scope,
      forbiddenOldPackage?: { bytes: string; signature: string },
    ) {
      await call(coordinator, "consent", current);
      await call(peer, "consent", current);
      if (forbiddenOldPackage) {
        await call(
          peer,
          "publishPackage",
          { ...current, ...forbiddenOldPackage },
          409,
        );
        const resigned = {
          ...current,
          bytes: forbiddenOldPackage.bytes,
          signature: await packageSignature(
            peer,
            conversationId,
            current,
            forbiddenOldPackage.bytes,
          ),
        };
        // Same KeyPackage is not valid for a second group even when the real
        // owner binds it to the new transcript using a fresh valid signature.
        await call(peer, "publishPackage", resigned, 409);
      }
      const bytes = opaque();
      const pkg = {
        bytes,
        signature: await packageSignature(peer, conversationId, current, bytes),
      };
      await call(peer, "publishPackage", { ...current, ...pkg });
      assert.deepEqual(await call(coordinator, "claimPackage", current), pkg);
      const commit = {
        ...current,
        receipt: randomUUID(),
        bytes: opaque(),
        welcome: opaque(),
      };
      assert.deepEqual(await call(coordinator, "commit", commit), { seq: 1 });
      const attempted = { ...current, receipt: randomUUID(), bytes: opaque() };
      await call(coordinator, "send", attempted, 409);
      await call(coordinator, "confirm", { ...current, epoch: 1 });
      await call(coordinator, "send", attempted, 409);
      assert.equal(
        (await call(peer, "confirm", { ...current, epoch: 1 })).state,
        "active",
      );
      return { pkg, commit };
    }

    const initialRequest = request(b, null);
    const initialStatus = await call(a, "request", initialRequest);
    const first = assertFresh(initialStatus, null, [a, b]);
    assert.equal(initialStatus.transitionReceipt, initialRequest.receipt);
    await verifyRequestApproval(initialStatus, a, initialRequest);
    // An older binary writing v1 rows directly must be stopped at the
    // persistence boundary after the v2-first head has been allocated.
    await assert.rejects(
      db.nativeMlsDmGeneration.create({
        data: {
          ...legacyScope(conversationId, [a, b]),
          conversationId,
          coordinatorDeviceId: a.deviceId,
          peerDeviceId: b.deviceId,
        },
      }),
    );
    assert.deepEqual(scopeOf(await call(a, "request", initialRequest)), first);
    await call(a, "request", request(b, null), 409);
    assert.equal(
      (
        await api(
          outsider,
          "challenge",
          input(outsider, "request", request(b, first)),
        )
      ).statusCode,
      404,
    );
    const firstActivation = await activate(a, b, first);
    const oldMessage = { ...first, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(a, "send", oldMessage), { seq: 2 });
    const oldPeerMessage = { ...first, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(b, "send", oldPeerMessage), { seq: 3 });
    const oldEvents = (await call(b, "read", { ...first, after: 0 })).events;
    assert.equal(oldEvents.length, 3);
    assert.equal(oldEvents[0].welcome, firstActivation.commit.welcome);
    assert.equal(oldEvents[1].bytes, oldMessage.bytes);

    // Stage exact, genuine old proofs before retiring the lost device.
    const oldReadProof = await signed(b, "read", { ...first, after: 0 });
    const oldSendProof = await signed(b, "send", {
      ...first,
      receipt: randomUUID(),
      bytes: opaque(),
    });
    const lostProof = await signed(a, "request", request(b, first));
    await db.nativeMlsDevice.update({
      where: { id: a.deviceId },
      data: { revokedAt: new Date() },
    });
    assert.equal((await api(a, "execute", lostProof)).statusCode, 404);
    assert.equal(
      (await api(a, "challenge", input(a, "request", request(b, first))))
        .statusCode,
      404,
    );
    const available = await call(replacementA, "status", {});
    assert.deepEqual(available.restartFrom, first);
    assert.equal(available.approvals.length, 0);
    assert.equal(available.roster.length, 0);

    const restart = request(b, first);
    const preStepUp = await signed(replacementA, "request", restart);
    const sessionBefore = await db.session.findUniqueOrThrow({
      where: { id: a.sessionId },
    });
    await db.session.update({
      where: { id: a.sessionId },
      data: { createdAt: new Date(Date.now() - 3600_000) },
    });
    try {
      const stale = await api(replacementA, "execute", preStepUp);
      assert.equal(stale.statusCode, 403, stale.body);
      assert.equal(stale.json().error, "step_up_required");
      assert.equal(
        await db.nativeMlsDmV2Generation.count({ where: { conversationId } }),
        1,
      );
    } finally {
      await db.nativeMlsDmV2Challenge.deleteMany({
        where: { id: preStepUp.challengeId },
      });
      await db.session.update({
        where: { id: a.sessionId },
        data: { createdAt: sessionBefore.createdAt },
      });
    }
    await call(replacementA, "request", { ...restart, previous: null }, 409);
    await call(
      replacementA,
      "request",
      {
        ...restart,
        previous: {
          ...first,
          groupId: "icmls_" + randomBytes(16).toString("hex"),
        },
      },
      409,
    );
    await call(
      replacementA,
      "request",
      {
        ...restart,
        previous: { ...first, rosterHash: hash("wrong predecessor") },
      },
      409,
    );
    await call(
      replacementA,
      "request",
      { ...restart, peerDeviceId: outsider.deviceId },
      404,
    );
    const lostKeyOnExactTranscript = await signed(
      replacementA,
      "request",
      restart,
      conversationId,
      a,
    );
    assert.equal(
      (await api(replacementA, "execute", lostKeyOnExactTranscript)).statusCode,
      409,
    );
    await db.nativeMlsDmV2Challenge.deleteMany({
      where: { id: lostKeyOnExactTranscript.challengeId },
    });
    const real = await signed(replacementA, "request", restart);
    // Two separately authenticated exact receipt retries must allocate one
    // group. The already-consumed signature itself must never execute again.
    const exactRetry = await signed(replacementA, "request", restart);
    const retryResponses = await Promise.all([
      api(replacementA, "execute", real),
      api(replacementA, "execute", exactRetry),
    ]);
    for (const result of retryResponses) {
      assert.equal(result.statusCode, 200, result.body);
      assert.equal(result.headers["cache-control"], "private, no-store");
      assert.equal(result.json().transitionReceipt, restart.receipt);
    }
    const secondStatus = retryResponses[0]!.json();
    const second = assertFresh(secondStatus, first, [replacementA, b]);
    assert.deepEqual(scopeOf(retryResponses[1]!.json()), second);
    await verifyRequestApproval(secondStatus, replacementA, restart);
    assert.deepEqual(
      secondStatus.requestApproval,
      retryResponses[1]!.json().requestApproval,
    );
    assert.equal((await api(replacementA, "execute", real)).statusCode, 409);
    const unselected = await call(replacementB, "status", {});
    assert.equal(unselected.state, "unrequested");
    assert.deepEqual(unselected.restartFrom, second);
    assert.deepEqual(unselected.previous, first);
    assert.equal(unselected.transitionReceipt, null);
    assert.equal(unselected.requestApproval, null);
    assert.deepEqual(unselected.roster, []);
    assert.deepEqual(unselected.approvals, []);
    await call(replacementB, "read", { ...second, after: 0 }, 404);
    await call(replacementB, "consent", second, 404);
    await call(replacementB, "claimPackage", second, 404);
    const retiredFirst = await db.nativeMlsDmV2Generation.findUniqueOrThrow({
      where: {
        conversationId_generation: {
          conversationId,
          generation: first.generation,
        },
      },
    });
    assert.equal(retiredFirst.state, "invalidated");
    assert.equal(retiredFirst.seq, 3);
    assert.equal(retiredFirst.groupId, first.groupId);
    assert.equal(
      await db.nativeMlsDmV2Generation.count({ where: { conversationId } }),
      2,
    );
    const firstRows = await db.nativeMlsDmV2Envelope.findMany({
      where: { conversationId, generation: first.generation },
      orderBy: { seq: "asc" },
    });
    assert.deepEqual(
      firstRows.map((e) => e.bytes),
      [firstActivation.commit.bytes, oldMessage.bytes, oldPeerMessage.bytes],
    );
    assert.deepEqual(
      firstRows.map((e) => e.welcome),
      [firstActivation.commit.welcome, null, null],
    );
    assert.equal(
      await db.nativeMlsDmV2Approval.count({
        where: { conversationId, generation: second.generation },
      }),
      0,
    );
    await assert.rejects(
      db.nativeMlsDmV2Generation.update({
        where: {
          conversationId_generation: {
            conversationId,
            generation: first.generation,
          },
        },
        data: { state: "active" },
      }),
    );

    // Other device and old group ID cannot recycle the transition receipt.
    await call(
      replacementA,
      "request",
      { ...restart, peerDeviceId: replacementB.deviceId },
      409,
    );
    await call(b, "request", request(replacementA, first), 409);
    await call(replacementA, "request", initialRequest, 409);
    for (const proof of [oldReadProof, oldSendProof]) {
      const result = await api(b, "execute", proof);
      assert.ok([404, 409].includes(result.statusCode), result.body);
      assert.equal(result.json().events, undefined);
      assert.equal(result.json().seq, undefined);
      await db.nativeMlsDmV2Challenge.deleteMany({
        where: { id: proof.challengeId },
      });
    }
    // A selected peer whose old session/device remains live still cannot read,
    // re-acknowledge or mutate an old generation under a newly signed request.
    await call(b, "read", { ...first, after: 0 }, 409);
    await call(b, "send", { ...oldMessage, receipt: randomUUID() }, 409);
    await call(b, "consent", first, 409);
    await call(b, "confirm", { ...first, epoch: 1 }, 409);
    await call(b, "publishPackage", { ...first, ...firstActivation.pkg }, 409);
    await call(b, "consent", { ...second, rosterHash: first.rosterHash }, 409);
    await call(
      replacementA,
      "consent",
      { ...second, groupId: first.groupId },
      409,
    );

    const secondActivation = await activate(
      replacementA,
      b,
      second,
      firstActivation.pkg,
    );
    const newPeerEvents = (await call(b, "read", { ...second, after: 0 }))
      .events;
    assert.equal(newPeerEvents.length, 1);
    assert.equal(newPeerEvents[0].bytes, secondActivation.commit.bytes);
    assert.equal(newPeerEvents[0].welcome, secondActivation.commit.welcome);
    assert.notEqual(newPeerEvents[0].welcome, firstActivation.commit.welcome);
    assert.equal(
      (await call(replacementA, "read", { ...second, after: 1 })).events.length,
      0,
    );
    const newMessage = { ...second, receipt: randomUUID(), bytes: opaque() };
    // A surviving selected device cannot transfer an old receipt into the new
    // group. Send a unique receipt under its fresh scope instead.
    await call(
      b,
      "send",
      {
        ...second,
        receipt: oldPeerMessage.receipt,
        bytes: opaque(),
      },
      409,
    );
    assert.deepEqual(await call(replacementA, "send", newMessage), { seq: 2 });
    assert.deepEqual(
      (await call(b, "read", { ...second, after: 1 })).events.map(
        (event: { bytes: string }) => event.bytes,
      ),
      [newMessage.bytes],
    );

    // Active devices can race two explicit restarts; only one CAS predecessor
    // may succeed. A delayed prior receipt cannot resurrect an older head.
    const candidate1 = request(b, second);
    const candidate2 = request(replacementA, second);
    const proof1 = await signed(replacementA, "request", candidate1);
    const proof2 = await signed(b, "request", candidate2);
    const raced = await Promise.all([
      api(replacementA, "execute", proof1),
      api(b, "execute", proof2),
    ]);
    assert.deepEqual(raced.map((r) => r.statusCode).sort(), [200, 409]);
    const winner = raced.find((r) => r.statusCode === 200)!.json();
    const third = assertFresh(winner, second, [replacementA, b]);
    await verifyRequestApproval(
      winner,
      winner.transitionReceipt === candidate1.receipt ? replacementA : b,
      winner.transitionReceipt === candidate1.receipt ? candidate1 : candidate2,
    );
    assert.ok(
      [candidate1.receipt, candidate2.receipt].includes(
        winner.transitionReceipt,
      ),
    );
    assert.equal(
      await db.nativeMlsDmV2Generation.count({ where: { conversationId } }),
      3,
    );
    assert.equal(
      (
        await db.nativeMlsDmV2Head.findUniqueOrThrow({
          where: { conversationId },
        })
      ).generation,
      third.generation,
    );
    const states = await db.nativeMlsDmV2Generation.findMany({
      where: { conversationId },
      orderBy: { generation: "asc" },
      select: { state: true },
    });
    assert.deepEqual(
      states.map((row) => row.state),
      ["invalidated", "invalidated", "pending"],
    );
    await call(replacementA, "request", restart, 409);
    await call(b, "read", { ...second, after: 0 }, 409);
    assert.deepEqual((await call(b, "status", {})).restartFrom, third);

    // A block racing a fresh restart must leave any resulting generation
    // invalidated once the block commits; unblocking cannot resurrect it.
    const blockProof = await signed(replacementA, "request", request(b, third));
    const blockData = { blockerId: b.ownerId, blockedId: a.ownerId };
    const [blockedRestart, block] = await Promise.all([
      api(replacementA, "execute", blockProof),
      db.blockedUser.create({ data: blockData }).then(
        () => ({ committed: true, error: null }),
        (error: unknown) => ({ committed: false, error }),
      ),
    ]);
    if (!block.committed) {
      // A database lock conflict can abort one participant; a failed block
      // does not count as a committed security change. Retry it in isolation.
      assert.match(String(block.error), /deadlock|write conflict|P2034/i);
      await db.blockedUser.create({ data: blockData });
    }
    assert.ok(
      [200, 404, 409, 503].includes(blockedRestart.statusCode),
      blockedRestart.body,
    );
    const latest =
      blockedRestart.statusCode === 200
        ? scopeOf(blockedRestart.json())
        : third;
    assert.equal(
      (await api(b, "challenge", input(b, "status", {}))).statusCode,
      404,
    );
    await db.blockedUser.deleteMany({
      where: { blockerId: b.ownerId, blockedId: a.ownerId },
    });
    const retired = await call(replacementA, "status", {});
    assert.equal(retired.state, "invalidated");
    assert.deepEqual(retired.restartFrom, latest);
    assert.deepEqual(
      retired.previous,
      latest.generation === third.generation ? second : third,
    );
    assert.equal(retired.approvals.length, 0);
    assert.equal(retired.roster.length, 0);
    assert.equal(retired.requestApproval, null);

    assert.deepEqual(
      await db.message.findMany({
        where: { conversationId },
        select: { id: true, content: true },
      }),
      [{ id: ordinary.id, content: ordinary.content }],
    );
    assert.equal(
      (
        await db.conversation.findUniqueOrThrow({
          where: { id: conversationId },
        })
      ).plaintextWritesClosed,
      false,
    );

    // A legacy v1 head is a valid predecessor, but never a transport for v2.
    // Seed existing encrypted rows directly; these are transport-only bytes.
    const legacyGroup = "icmls_" + randomBytes(16).toString("hex");
    const legacy = {
      generation: 1,
      groupId: legacyGroup,
      rosterHash: hash(
        JSON.stringify([
          legacyConversationId,
          1,
          legacyGroup,
          [replacementA, b]
            .sort((x, y) => (x.ownerId < y.ownerId ? -1 : 1))
            .map(tuple),
        ]),
      ),
    };
    await db.nativeMlsDmGeneration.create({
      data: {
        conversationId: legacyConversationId,
        ...legacy,
        coordinatorDeviceId: replacementA.deviceId,
        peerDeviceId: b.deviceId,
        state: "active",
        epoch: 1,
        seq: 2,
      },
    });
    const legacyCommit = opaque(),
      legacyWelcome = opaque(),
      legacyMessage = opaque();
    const legacyCommitReceipt = randomUUID();
    const legacyMessageReceipt = randomUUID();
    await db.nativeMlsDmEnvelope.createMany({
      data: [
        {
          conversationId: legacyConversationId,
          seq: 1,
          deviceId: replacementA.deviceId,
          receipt: legacyCommitReceipt,
          kind: "commit",
          bytes: legacyCommit,
          welcome: legacyWelcome,
        },
        {
          conversationId: legacyConversationId,
          seq: 2,
          deviceId: b.deviceId,
          receipt: legacyMessageReceipt,
          kind: "application",
          bytes: legacyMessage,
        },
      ],
    });
    const legacyPackage = opaque();
    await db.nativeMlsDmPackage.create({
      data: {
        digest: hash(Buffer.from(legacyPackage, "base64url")),
        deviceId: b.deviceId,
        conversationId: legacyConversationId,
        generation: 1,
        bytes: legacyPackage,
        signature: await b.sign(
          JSON.stringify([
            "incommon:native-mls-dm-keypackage:v1",
            ...tuple(b),
            legacyConversationId,
            legacyGroup,
            1,
            legacy.rosterHash,
            legacyPackage,
          ]),
        ),
        expiresAt: new Date(Date.now() + 600000),
        claimedAt: new Date(),
      },
    });
    const legacyStatus = await call(
      replacementA,
      "status",
      {},
      200,
      legacyConversationId,
    );
    assert.deepEqual(legacyStatus.restartFrom, legacy);
    assert.equal(legacyStatus.approvals.length, 0);
    const v1Prefix = "/api/secure-messages/mls/conversation/";
    const legacySelectors = input(
      replacementA,
      "status",
      {},
      legacyConversationId,
    );
    const v1Offer = await api(
      replacementA,
      "challenge",
      legacySelectors,
      v1Prefix,
    );
    assert.equal(v1Offer.statusCode, 200, v1Offer.body);
    const { challengeId, expiresAt } = v1Offer.json();
    const legacyProof = {
      ...legacySelectors,
      challengeId,
      signature: await replacementA.sign(
        JSON.stringify([
          "incommon:native-mls-operation:v1",
          "status",
          origin,
          replacementA.ownerId,
          challengeId,
          replacementA.deviceId,
          legacyConversationId,
          expiresAt,
          legacySelectors.payloadDigest,
        ]),
      ),
      payload: "{}",
    };
    const upgrade = await call(
      replacementA,
      "request",
      request(b, legacy),
      200,
      legacyConversationId,
    );
    const upgraded = assertFresh(
      upgrade,
      legacy,
      [replacementA, b],
      legacyConversationId,
    );
    assert.equal(upgraded.generation, 2);
    const legacyRoute = await api(
      replacementA,
      "challenge",
      input(
        replacementA,
        "read",
        { generation: 1, after: 0 },
        legacyConversationId,
      ),
      "/api/secure-messages/mls/conversation/",
    );
    assert.equal(legacyRoute.statusCode, 404);
    assert.equal(
      (await api(replacementA, "execute", legacyProof, v1Prefix)).statusCode,
      404,
    );

    assert.equal(
      (
        await db.nativeMlsDmGeneration.findUniqueOrThrow({
          where: { conversationId: legacyConversationId },
        })
      ).state,
      "invalidated",
    );
    const persistedLegacy = await db.nativeMlsDmEnvelope.findMany({
      where: { conversationId: legacyConversationId },
      orderBy: { seq: "asc" },
    });
    assert.equal(persistedLegacy.length, 2);
    assert.deepEqual(
      persistedLegacy.map((e) => e.bytes),
      [legacyCommit, legacyMessage],
    );
    await call(
      replacementA,
      "read",
      { ...legacy, after: 0 },
      409,
      legacyConversationId,
    );
    await call(b, "read", { ...legacy, after: 0 }, 409, legacyConversationId);
    await call(replacementA, "consent", upgraded, 200, legacyConversationId);
    await call(b, "consent", upgraded, 200, legacyConversationId);
    await call(
      b,
      "publishPackage",
      {
        ...upgraded,
        bytes: legacyPackage,
        signature: await packageSignature(
          b,
          legacyConversationId,
          upgraded,
          legacyPackage,
        ),
      },
      409,
      legacyConversationId,
    );
    const legacySuccessorPackage = opaque();
    await call(
      b,
      "publishPackage",
      {
        ...upgraded,
        bytes: legacySuccessorPackage,
        signature: await packageSignature(
          b,
          legacyConversationId,
          upgraded,
          legacySuccessorPackage,
        ),
      },
      200,
      legacyConversationId,
    );
    await call(
      replacementA,
      "claimPackage",
      upgraded,
      200,
      legacyConversationId,
    );
    const successorCommit = {
      ...upgraded,
      receipt: legacyCommitReceipt,
      bytes: opaque(),
      welcome: opaque(),
    };
    await call(
      replacementA,
      "commit",
      successorCommit,
      409,
      legacyConversationId,
    );
    assert.deepEqual(
      await call(
        replacementA,
        "commit",
        {
          ...successorCommit,
          receipt: randomUUID(),
        },
        200,
        legacyConversationId,
      ),
      { seq: 1 },
    );
    await call(
      replacementA,
      "confirm",
      { ...upgraded, epoch: 1 },
      200,
      legacyConversationId,
    );
    await call(
      b,
      "confirm",
      { ...upgraded, epoch: 1 },
      200,
      legacyConversationId,
    );
    await call(
      b,
      "send",
      {
        ...upgraded,
        receipt: legacyMessageReceipt,
        bytes: opaque(),
      },
      409,
      legacyConversationId,
    );
    const successorEvents = (
      await call(
        b,
        "read",
        { ...upgraded, after: 0 },
        200,
        legacyConversationId,
      )
    ).events;
    assert.equal(successorEvents.length, 1);
    assert.equal(successorEvents[0].bytes, successorCommit.bytes);
    assert.equal(successorEvents[0].welcome, successorCommit.welcome);

    // A v1 participant loses and physically deletes its original device before
    // the v2 migration. The old v1 generation cascades, but its predecessor
    // identity must remain immutable and cannot silently turn into gen1.
    const deletedLegacy = legacyScope(deletedLegacyConversationId, [
      replacementA,
      replacementB,
    ]);
    await db.nativeMlsDmGeneration.create({
      data: {
        ...deletedLegacy,
        conversationId: deletedLegacyConversationId,
        coordinatorDeviceId: replacementA.deviceId,
        peerDeviceId: replacementB.deviceId,
        state: "active",
        epoch: 1,
        seq: 1,
      },
    });
    await db.nativeMlsDmEnvelope.create({
      data: {
        conversationId: deletedLegacyConversationId,
        seq: 1,
        deviceId: replacementA.deviceId,
        receipt: randomUUID(),
        kind: "commit",
        bytes: opaque(),
        welcome: opaque(),
      },
    });
    const deletedPackage = opaque();
    const deletedDigest = hash(Buffer.from(deletedPackage, "base64url"));
    await db.nativeMlsDmPackage.create({
      data: {
        digest: deletedDigest,
        deviceId: replacementB.deviceId,
        conversationId: deletedLegacyConversationId,
        generation: 1,
        bytes: deletedPackage,
        signature: await replacementB.sign(
          JSON.stringify([
            "incommon:native-mls-dm-keypackage:v1",
            ...tuple(replacementB),
            deletedLegacyConversationId,
            deletedLegacy.groupId,
            1,
            deletedLegacy.rosterHash,
            deletedPackage,
          ]),
        ),
        expiresAt: new Date(Date.now() + 600000),
        claimedAt: new Date(),
      },
    });
    await db.nativeMlsDevice.delete({ where: { id: replacementB.deviceId } });
    assert.equal(
      await db.nativeMlsDmGeneration.findUnique({
        where: { conversationId: deletedLegacyConversationId },
      }),
      null,
    );
    assert.equal(
      await db.nativeMlsDmEnvelope.count({
        where: { conversationId: deletedLegacyConversationId },
      }),
      0,
    );
    assert.equal(
      await db.nativeMlsDmPackage.findUnique({
        where: { digest: deletedDigest },
      }),
      null,
    );
    assert.ok(
      await db.nativeMlsPackageDigest.findUnique({
        where: { digest: deletedDigest },
      }),
    );
    const savedPredecessor =
      await db.nativeMlsDmV1Predecessor.findUniqueOrThrow({
        where: { conversationId: deletedLegacyConversationId },
      });
    assert.deepEqual(scopeOf(savedPredecessor), deletedLegacy);
    await assert.rejects(
      db.nativeMlsDmV1Predecessor.delete({
        where: { conversationId: deletedLegacyConversationId },
      }),
    );
    const deletedHead = await call(
      replacementA,
      "status",
      {},
      200,
      deletedLegacyConversationId,
    );
    assert.deepEqual(deletedHead.restartFrom, deletedLegacy);
    assert.equal(deletedHead.requestApproval, null);
    await call(
      replacementA,
      "request",
      request(b, null),
      409,
      deletedLegacyConversationId,
    );
    await assert.rejects(
      db.nativeMlsDmGeneration.create({
        data: {
          ...legacyScope(deletedLegacyConversationId, [replacementA, b]),
          conversationId: deletedLegacyConversationId,
          coordinatorDeviceId: replacementA.deviceId,
          peerDeviceId: b.deviceId,
        },
      }),
    );
    const replacementRequest = request(b, deletedLegacy);
    const replaced = await call(
      replacementA,
      "request",
      replacementRequest,
      200,
      deletedLegacyConversationId,
    );
    const replacedScope = assertFresh(
      replaced,
      deletedLegacy,
      [replacementA, b],
      deletedLegacyConversationId,
    );
    assert.equal(replacedScope.generation, 2);
    await verifyRequestApproval(
      replaced,
      replacementA,
      replacementRequest,
      deletedLegacyConversationId,
    );
    await call(
      b,
      "read",
      { ...deletedLegacy, after: 0 },
      409,
      deletedLegacyConversationId,
    );
    await call(
      replacementA,
      "consent",
      replacedScope,
      200,
      deletedLegacyConversationId,
    );
    await call(b, "consent", replacedScope, 200, deletedLegacyConversationId);
    await call(
      b,
      "publishPackage",
      {
        ...replacedScope,
        bytes: deletedPackage,
        signature: await packageSignature(
          b,
          deletedLegacyConversationId,
          replacedScope,
          deletedPackage,
        ),
      },
      409,
      deletedLegacyConversationId,
    );
  },
);
