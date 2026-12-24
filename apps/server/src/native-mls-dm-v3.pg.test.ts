import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import {
  queueGroupInvitations,
  respondToGroupInvitation,
} from "@blabber/api/lib/group-invitations";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

// Synthetic control-plane bytes only. Real browser MLS tests verify the actual
// protocol encryption, recipient credentials, and Welcome decryption.
const run = process.env.RUN_NATIVE_MLS_DM_V3_PG === "1";
const origin = "http://127.0.0.1:38329";
const path = (version: 1 | 2 | 3) =>
  "/api/secure-messages/mls/conversation" +
  (version === 1 ? "" : "-v" + version) +
  "/";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64url");
const opaque = () => randomBytes(48).toString("base64url");
type Action =
  | "status"
  | "request"
  | "consent"
  | "publishPackage"
  | "claimPackages"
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
  mlsPublicKey = randomBytes(32).toString("base64url"),
) {
  const keys = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  return {
    ownerId,
    accountUuid,
    sessionId,
    deviceId: randomBytes(8).toString("hex"),
    bindingPublicKey: Buffer.from(
      await webcrypto.subtle.exportKey("raw", keys.publicKey),
    ).toString("base64url"),
    // Use real canonical 32-byte transport fixture claims, not secret keys.
    mlsPublicKey: Buffer.from(mlsPublicKey, "base64url").toString("base64url"),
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

function tuple(d: Device) {
  return [
    origin,
    d.ownerId,
    d.accountUuid,
    d.deviceId,
    d.bindingPublicKey,
    d.mlsPublicKey,
  ];
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const order = (devices: Device[]) =>
  [...devices].sort(
    (a, b) => compare(a.ownerId, b.ownerId) || compare(a.deviceId, b.deviceId),
  );
function scopeOf(status: Scope): Scope {
  return {
    generation: status.generation,
    groupId: status.groupId,
    rosterHash: status.rosterHash,
  };
}
function digestRoster(
  conversationId: string,
  current: Scope,
  previous: Scope | null,
  coordinator: Device,
  devices: Device[],
) {
  return hash(
    JSON.stringify([
      "incommon:native-mls-dm-roster:v3",
      conversationId,
      current.generation,
      current.groupId,
      previous
        ? [previous.generation, previous.groupId, previous.rosterHash]
        : null,
      coordinator.deviceId,
      order(devices).map(tuple),
    ]),
  );
}
async function signedPackage(
  d: Device,
  conversationId: string,
  scope: Scope,
  bytes = opaque(),
) {
  return {
    bytes,
    signature: await d.sign(
      JSON.stringify([
        "incommon:native-mls-dm-keypackage:v3",
        ...tuple(d),
        conversationId,
        scope.groupId,
        scope.generation,
        scope.rosterHash,
        bytes,
      ]),
    ),
  };
}

test(
  "V3 generalized groups: exact all-leaf approval, Welcome isolation, live membership, fresh successors, and no transport downgrade",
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
    const a = await freshDevice(randomUUID()),
      b = await freshDevice(randomUUID()),
      c = await freshDevice(randomUUID()),
      d = await freshDevice(randomUUID());
    const a1 = await freshDevice(a.ownerId, a.accountUuid, a.sessionId);
    const a2 = await freshDevice(a.ownerId, a.accountUuid, a.sessionId);
    const duplicate = await freshDevice(
      a.ownerId,
      a.accountUuid,
      a.sessionId,
      b.mlsPublicKey,
    );
    const b1 = await freshDevice(b.ownerId, b.accountUuid, b.sessionId);
    const c1 = await freshDevice(c.ownerId, c.accountUuid, c.sessionId);
    const users = [a, b, c, d],
      devices = [a, a1, a2, duplicate, b, b1, c, c1, d];
    const ids = users.map((u) => u.ownerId);
    const group = randomUUID(),
      publicGroup = randomUUID(),
      channel = randomUUID(),
      legacyDm = randomUUID(),
      projectGroup = randomUUID(),
      v3FirstDm = randomUUID();
    const conversations = [
      group,
      publicGroup,
      channel,
      legacyDm,
      projectGroup,
      v3FirstDm,
    ];
    const apps = new Map<string, FastifyInstance>();
    t.after(async () => {
      await Promise.all([...apps.values()].map((app) => app.close()));
      await db.project.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.conversation.deleteMany({
        where: { id: { in: conversations } },
      });
      await db.user.deleteMany({ where: { id: { in: ids } } });
      await db.$disconnect();
    });

    await db.user.createMany({
      data: users.map((u) => ({
        id: u.ownerId,
        name: "Local native MLS v3 fixture",
        email: u.ownerId + "@example.test",
      })),
    });
    await db.session.createMany({
      data: users.map((u) => ({
        id: u.sessionId,
        userId: u.ownerId,
        token: randomUUID(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      })),
    });
    await db.nativeMlsIdentity.createMany({
      data: users.map((u) => ({
        ownerId: u.ownerId,
        accountUuid: u.accountUuid,
      })),
    });
    await db.nativeMlsDevice.createMany({
      data: devices.map((u) => ({
        id: u.deviceId,
        ownerId: u.ownerId,
        bindingPublicKey: u.bindingPublicKey,
        claimedMlsPublicKey: u.mlsPublicKey,
      })),
    });
    for (const [conversationId, members, type, isPublic] of [
      [group, [a, b, c], "group", false],
      [publicGroup, [a, b, c], "group", true],
      [channel, [a, b, c], "channel", false],
      [legacyDm, [a, b], "dm", false],
      [projectGroup, [a, b, c], "group", false],
      [v3FirstDm, [a, b], "dm", false],
    ] as const) {
      await db.conversation.create({
        data: {
          id: conversationId,
          type,
          isPublic,
          createdById: a.ownerId,
          participants: {
            create: members.map((u, i) => ({
              userId: u.ownerId,
              role: i ? "member" : "owner",
              status: "active",
            })),
          },
        },
      });
    }
    await db.project.create({
      data: {
        ownerId: a.ownerId,
        conversationId: projectGroup,
        title: "Not a general private group",
        isPublic: false,
      },
    });
    // An accepted group is not a new direct-message request. Consent in the
    // encrypted group is still independently required from this restrictive user.
    await db.user.update({
      where: { id: c.ownerId },
      data: { chatWhoCanMessage: "nobody" },
    });
    const ordinary = await db.message.create({
      data: {
        conversationId: group,
        senderId: a.ownerId,
        content: "Ordinary fixture not copied into the encrypted transport",
      },
    });
    for (const u of users) {
      const app = Fastify();
      apps.set(u.ownerId, app);
      const options = {
        db,
        origin,
        redis: null,
        session: async () => ({ userId: u.ownerId, sessionId: u.sessionId }),
      };
      registerNativeMlsDevicePilot(app, options);
      registerNativeMlsDmPilot(app, options);
      registerNativeMlsDmV2Pilot(app, options);
      registerNativeMlsDmV3Pilot(app, options);
    }
    const guest = Fastify();
    apps.set("guest", guest);
    registerNativeMlsDmV3Pilot(guest, {
      db,
      origin,
      redis: null,
      session: async () => null,
    });

    function api(
      device: Device | null,
      route: "challenge" | "execute",
      payload: object,
      version: 1 | 2 | 3 = 3,
      headers: Record<string, string> = {},
    ) {
      return apps.get(device?.ownerId ?? "guest")!.inject({
        method: "POST",
        url: path(version) + route,
        payload,
        headers: { origin, "content-type": "application/json", ...headers },
      });
    }
    function input(
      device: Device,
      action: Action,
      payload: object,
      conv = group,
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
      conv = group,
      version: 1 | 2 | 3 = 3,
      signer = device,
    ) {
      const request = input(device, action, payload, conv);
      const started = await api(device, "challenge", request, version);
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
        "incommon:native-mls-operation:v" + version,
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
      expected: number | number[] = 200,
      conv = group,
      version: 1 | 2 | 3 = 3,
    ) {
      const proof = await signed(device, action, payload, conv, version);
      const result = await api(device, "execute", proof, version);
      const allowed = Array.isArray(expected) ? expected : [expected];
      assert.ok(
        allowed.includes(result.statusCode),
        action +
          " expected " +
          allowed +
          ": " +
          result.statusCode +
          " " +
          result.body,
      );
      assert.equal(result.headers["cache-control"], "private, no-store");
      if (result.statusCode !== 200 && version === 3) {
        const body = result.json();
        assert.equal(body.events, undefined);
        assert.equal(body.packages, undefined);
        assert.equal(body.seq, undefined);
        await db.nativeMlsV3Challenge.deleteMany({
          where: { id: proof.challengeId },
        });
      }
      return result.json();
    }
    const request = (
      selected: Device[],
      previous: Scope | null,
      receipt = randomUUID(),
    ) => ({
      selectedDeviceIds: selected.map((u) => u.deviceId).sort(),
      previous,
      receipt,
    });
    async function verifyApproval(
      value: any,
      device: Device,
      action: "request" | "consent" | "confirm",
      payload: object,
      conv = group,
    ) {
      assert.equal(value.deviceId, device.deviceId);
      assert.equal(value.action, action);
      assert.equal(value.payload, JSON.stringify(payload));
      const transcript = JSON.parse(value.transcript);
      assert.equal(transcript.length, 9);
      assert.deepEqual(transcript.slice(0, 4), [
        "incommon:native-mls-operation:v3",
        action,
        origin,
        device.ownerId,
      ]);
      assert.equal(transcript[5], device.deviceId);
      assert.equal(transcript[6], conv);
      assert.equal(transcript[8], hash(value.payload));
      const key = await webcrypto.subtle.importKey(
        "raw",
        Buffer.from(device.bindingPublicKey, "base64url"),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      assert.ok(
        await webcrypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          Buffer.from(value.signature, "base64url"),
          Buffer.from(value.transcript),
        ),
      );
    }
    async function fresh(
      status: any,
      previous: Scope | null,
      coordinator: Device,
      selected: Device[],
      intent: ReturnType<typeof request>,
      conv = group,
    ) {
      const scope = scopeOf(status);
      assert.equal(status.state, "pending");
      assert.equal(scope.generation, (previous?.generation ?? 0) + 1);
      assert.notEqual(scope.groupId, previous?.groupId);
      assert.notEqual(scope.rosterHash, previous?.rosterHash);
      assert.equal(
        scope.rosterHash,
        digestRoster(conv, scope, previous, coordinator, selected),
      );
      assert.deepEqual(status.restartFrom, scope);
      assert.deepEqual(status.previous, previous);
      assert.equal(status.transitionReceipt, intent.receipt);
      assert.equal(status.coordinatorDeviceId, coordinator.deviceId);
      assert.equal(status.epoch, 0);
      assert.equal(status.hasPackage, false);
      assert.deepEqual(status.consentedDeviceIds, []);
      assert.deepEqual(status.confirmedDeviceIds, []);
      assert.deepEqual(status.publishedDeviceIds, []);
      assert.deepEqual(status.claimedDeviceIds, []);
      assert.deepEqual(
        status.roster.map((u: { deviceId: string }) => u.deviceId),
        order(selected).map((u) => u.deviceId),
      );
      await verifyApproval(
        status.requestApproval,
        coordinator,
        "request",
        intent,
        conv,
      );
      return scope;
    }
    async function activate(
      current: Scope,
      selected: Device[],
      coordinator: Device,
      rejectOldPackage?: { device: Device; bytes: string },
      conv = group,
    ) {
      const callHere = (
        device: Device,
        action: Action,
        payload: object,
        expected = 200,
      ) => call(device, action, payload, expected, conv);
      // Exercise every negative/retry branch on generation one. Later
      // generations retain fresh consent, packages, tag confirmation and
      // recipient checks without exhausting the real account rate limiter.
      const thorough = conv === group && current.generation === 1;
      const peers = order(selected).filter(
        (u) => u.deviceId !== coordinator.deviceId,
      );
      // The devices (not accounts) constitute the independent consensus.
      const tardy =
        peers.find((peer) => peer.ownerId === coordinator.ownerId) ?? peers[0]!;
      for (const u of selected.filter((u) => u !== tardy))
        await callHere(u, "consent", current);
      if (thorough) {
        const p0 = await signedPackage(tardy, conv, current);
        await callHere(tardy, "publishPackage", { ...current, ...p0 }, 409);
        await callHere(coordinator, "claimPackages", current, 409);
      }
      await callHere(tardy, "consent", current);
      if (rejectOldPackage)
        await callHere(
          rejectOldPackage.device,
          "publishPackage",
          {
            ...current,
            ...(await signedPackage(
              rejectOldPackage.device,
              conv,
              current,
              rejectOldPackage.bytes,
            )),
          },
          409,
        );
      const packages = new Map<string, { bytes: string; signature: string }>();
      for (const [i, peer] of peers.entries()) {
        const pkg = await signedPackage(peer, conv, current);
        const prior = packages.values().next().value;
        if (thorough && prior) {
          // Reusing a different leaf's exact package or re-signing its bytes
          // does not satisfy this generation's missing independent package.
          await callHere(peer, "publishPackage", { ...current, ...prior }, 409);
          await callHere(
            peer,
            "publishPackage",
            {
              ...current,
              ...(await signedPackage(peer, conv, current, prior.bytes)),
            },
            409,
          );
        }
        packages.set(peer.deviceId, pkg);
        await callHere(peer, "publishPackage", { ...current, ...pkg });
        if (thorough)
          await callHere(peer, "publishPackage", { ...current, ...pkg });
        if (thorough && i !== peers.length - 1) {
          const observed = await callHere(coordinator, "status", {});
          assert.equal(observed.hasPackage, false);
          assert.equal(observed.publishedDeviceIds.length, i + 1);
          assert.deepEqual(observed.claimedDeviceIds, []);
          await callHere(coordinator, "claimPackages", current, 409);
          assert.equal(
            await db.nativeMlsV3Package.count({
              where: {
                conversationId: conv,
                generation: current.generation,
                claimedAt: { not: null },
              },
            }),
            0,
          );
        }
      }
      if (thorough) {
        const before = await callHere(coordinator, "status", {});
        assert.equal(before.hasPackage, true);
        assert.deepEqual(
          [...before.publishedDeviceIds].sort(),
          peers.map((u) => u.deviceId).sort(),
        );
        await callHere(tardy, "claimPackages", current, 409);
      }
      const claim = await callHere(coordinator, "claimPackages", current);
      assert.deepEqual(
        claim.packages,
        peers.map((u) => ({
          deviceId: u.deviceId,
          ...packages.get(u.deviceId),
        })),
      );
      if (thorough)
        assert.deepEqual(
          await callHere(coordinator, "claimPackages", current),
          claim,
        );
      const commit = {
        ...current,
        receipt: randomUUID(),
        bytes: opaque(),
        welcome: opaque(),
      };
      if (thorough)
        await callHere(
          coordinator,
          "send",
          { ...current, receipt: randomUUID(), bytes: opaque() },
          409,
        );
      assert.deepEqual(await callHere(coordinator, "commit", commit), {
        seq: 1,
      });
      if (thorough)
        assert.deepEqual(await callHere(coordinator, "commit", commit), {
          seq: 1,
        });
      for (const member of selected) {
        const got = (await callHere(member, "read", { ...current, after: 0 }))
          .events;
        assert.equal(got.length, 1);
        assert.equal(got[0].kind, "commit");
        assert.equal(got[0].bytes, commit.bytes);
        assert.equal(
          got[0].welcome,
          member === coordinator ? null : commit.welcome,
        );
      }
      const premature = { ...current, receipt: randomUUID(), bytes: opaque() };
      const groupStateTag = hash(randomBytes(32));
      const confirmation = { ...current, epoch: 1, groupStateTag };
      for (const u of selected.filter((u) => u !== tardy))
        await callHere(u, "confirm", confirmation);
      if (thorough) {
        await callHere(coordinator, "send", premature, 409);
        await callHere(
          tardy,
          "confirm",
          { ...confirmation, groupStateTag: hash(randomBytes(32)) },
          409,
        );
        const notReady = await callHere(coordinator, "status", {});
        assert.equal(notReady.state, "quarantined");
        assert.ok(!notReady.confirmedDeviceIds.includes(tardy.deviceId));
        assert.equal(notReady.confirmedDeviceIds.length, selected.length - 1);
      }
      const activated = await callHere(tardy, "confirm", confirmation);
      assert.equal(activated.state, "active");
      assert.deepEqual(
        [...activated.confirmedDeviceIds].sort(),
        selected.map((u) => u.deviceId).sort(),
      );
      assert.equal(activated.approvals.length, selected.length * 2);
      for (const u of selected) {
        await verifyApproval(
          activated.approvals.find(
            (p: any) => p.deviceId === u.deviceId && p.action === "consent",
          ),
          u,
          "consent",
          current,
          conv,
        );
        await verifyApproval(
          activated.approvals.find(
            (p: any) => p.deviceId === u.deviceId && p.action === "confirm",
          ),
          u,
          "confirm",
          confirmation,
          conv,
        );
      }
      return { commit, packages };
    }

    const statusRequest = input(a, "status", {});
    assert.equal((await api(null, "challenge", statusRequest)).statusCode, 401);
    assert.equal(
      (
        await api(a, "challenge", statusRequest, 3, {
          origin: "https://wrong.invalid",
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await api(a, "challenge", statusRequest, 3, {
          authorization: "Bearer forbidden",
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (await api(d, "challenge", input(d, "status", {}))).statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, publicGroup)))
        .statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, channel))).statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, projectGroup)))
        .statusCode,
      404,
    );
    const initial = await call(a, "status", {});
    assert.deepEqual(
      initial.eligibleMembers
        .map((member: { ownerId: string }) => member.ownerId)
        .sort(),
      [a.ownerId, b.ownerId, c.ownerId].sort(),
    );
    assert.ok(
      initial.eligibleMembers
        .find((member: { ownerId: string }) => member.ownerId === a.ownerId)
        .devices.some((u: { deviceId: string }) => u.deviceId === a1.deviceId),
    );

    const selected = [a, a1, b, c];
    const intent = request(selected, null);
    await call(a, "request", request([a, b], null), 409);
    await call(a, "request", request([a, b, c, d], null), 404);
    await call(a, "request", request([a, a1, a2, b, c], null), 409);
    await call(a, "request", request([a1, b, c], null), 409);
    await call(a, "request", request([a, duplicate, b, c], null), 409);
    await call(
      a,
      "request",
      { ...intent, selectedDeviceIds: [...intent.selectedDeviceIds].reverse() },
      400,
    );
    await call(
      a,
      "request",
      {
        ...intent,
        selectedDeviceIds: [...intent.selectedDeviceIds, a.deviceId].sort(),
      },
      400,
    );
    assert.equal(
      await db.nativeMlsV3Head.count({ where: { conversationId: group } }),
      0,
    );

    const firstStatus = await call(a, "request", intent);
    const first = await fresh(firstStatus, null, a, selected, intent);
    assert.deepEqual(scopeOf(await call(a, "request", intent)), first);
    const forgedConsent = await signed(a1, "consent", first, group, 3, a);
    assert.equal((await api(a1, "execute", forgedConsent)).statusCode, 409);
    await db.nativeMlsV3Challenge.deleteMany({
      where: { id: forgedConsent.challengeId },
    });
    const fixture = await activate(first, selected, a);
    const notSelected = await call(a2, "status", {});
    assert.equal(notSelected.state, "unrequested");
    assert.deepEqual(notSelected.restartFrom, first);
    assert.equal(notSelected.requestApproval, null);
    assert.deepEqual(notSelected.roster, []);
    await call(a2, "read", { ...first, after: 0 }, 404);
    await call(b1, "read", { ...first, after: 0 }, 404);
    await call(
      a2,
      "send",
      { ...first, receipt: randomUUID(), bytes: opaque() },
      404,
    );
    assert.equal(
      (await api(d, "challenge", input(d, "read", { ...first, after: 0 })))
        .statusCode,
      404,
    );
    const oldMessage = { ...first, receipt: randomUUID(), bytes: opaque() };
    const duplicateSend = await Promise.all([
      signed(c, "send", oldMessage),
      signed(c, "send", oldMessage),
    ]);
    const sent = await Promise.all(
      duplicateSend.map((proof) => api(c, "execute", proof)),
    );
    for (const response of sent) {
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json(), { seq: 2 });
    }
    await call(c, "send", { ...oldMessage, bytes: opaque() }, 409);

    // A group member removal races genuinely pre-issued sends. A send before
    // committed removal can finish; once removal commits no old event is admitted.
    const oldRead = await signed(b, "read", { ...first, after: 0 });
    const oldSend = await signed(a, "send", {
      ...first,
      receipt: randomUUID(),
      bytes: opaque(),
    });
    const removal = db.conversationParticipant.update({
      where: {
        conversationId_userId: { conversationId: group, userId: b.ownerId },
      },
      data: { status: "removed", leftAt: new Date() },
    });
    const [sendResult, removed] = await Promise.all([
      api(a, "execute", oldSend),
      removal.then(
        () => ({ ok: true, error: null }),
        (error: unknown) => ({ ok: false, error }),
      ),
    ]);
    if (!removed.ok) {
      assert.match(String(removed.error), /deadlock|write conflict|P2034/i);
      await db.conversationParticipant.update({
        where: {
          conversationId_userId: { conversationId: group, userId: b.ownerId },
        },
        data: { status: "removed", leftAt: new Date() },
      });
    }
    assert.ok(
      [200, 404, 409, 503].includes(sendResult.statusCode),
      sendResult.body,
    );
    const retired = await call(a, "status", {});
    assert.equal(retired.state, "invalidated");
    assert.deepEqual(retired.restartFrom, first);
    assert.equal((await api(b, "execute", oldRead)).statusCode, 404);
    assert.equal(
      (await api(b, "challenge", input(b, "status", {}))).statusCode,
      404,
    );
    await call(
      c,
      "send",
      { ...first, receipt: randomUUID(), bytes: opaque() },
      [404, 409],
    );
    await call(a, "read", { ...first, after: 0 }, [404, 409]);

    const selected2 = [a, a1, c];
    await call(a, "request", request(selected, first), 404);
    const intent2 = request(selected2, first);
    const second = await fresh(
      await call(a, "request", intent2),
      first,
      a,
      selected2,
      intent2,
    );
    assert.equal(
      (
        await db.nativeMlsV3Generation.findUniqueOrThrow({
          where: {
            conversationId_generation: {
              conversationId: group,
              generation: first.generation,
            },
          },
        })
      ).state,
      "invalidated",
    );
    await assert.rejects(
      db.nativeMlsV3Generation.update({
        where: {
          conversationId_generation: {
            conversationId: group,
            generation: first.generation,
          },
        },
        data: { state: "active" },
      }),
    );
    const oldStored = await db.nativeMlsV3Envelope.findMany({
      where: { conversationId: group, generation: first.generation },
      orderBy: { seq: "asc" },
    });
    assert.equal(oldStored[0]!.bytes, fixture.commit.bytes);
    assert.equal(oldStored[1]!.bytes, oldMessage.bytes);
    assert.equal(
      await db.nativeMlsV3Approval.count({
        where: { conversationId: group, generation: second.generation },
      }),
      0,
    );
    const secondFixture = await activate(second, selected2, a, {
      device: c,
      bytes: fixture.packages.get(c.deviceId)!.bytes,
    });
    const successorEvents = (await call(c, "read", { ...second, after: 0 }))
      .events;
    assert.equal(successorEvents.length, 1);
    assert.equal(successorEvents[0].welcome, secondFixture.commit.welcome);
    assert.notEqual(successorEvents[0].welcome, fixture.commit.welcome);
    await call(
      c,
      "send",
      { ...second, receipt: oldMessage.receipt, bytes: opaque() },
      409,
    );
    await call(c, "read", { ...first, after: 0 }, 409);

    // An outstanding invitation is not membership or encryption consent. Once
    // accepted, the exact new roster includes the new member and nothing old.
    await db.user.update({
      where: { id: d.ownerId },
      data: { chatWhoCanInvite: "everyone" },
    });
    await db.$transaction((tx) =>
      queueGroupInvitations(tx, group, a.ownerId, [d.ownerId]),
    );
    const pending = await db.conversationJoinRequest.findUniqueOrThrow({
      where: {
        conversationId_recipientId: {
          conversationId: group,
          recipientId: d.ownerId,
        },
      },
    });
    assert.equal(pending.status, "pending");
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}))).statusCode,
      404,
    );
    assert.equal(
      (await api(d, "challenge", input(d, "status", {}))).statusCode,
      404,
    );
    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, d.ownerId, pending.id, "accept"),
      ),
      { conversationId: group },
    );
    const updated = await call(a, "status", {});
    assert.equal(updated.state, "invalidated");
    assert.deepEqual(updated.restartFrom, second);
    await call(a, "request", request(selected2, second), 409);
    const selected3 = [a, c, d];
    const intent3 = request(selected3, second);
    const third = await fresh(
      await call(a, "request", intent3),
      second,
      a,
      selected3,
      intent3,
    );
    assert.equal((await call(a1, "status", {})).state, "unrequested");
    await call(d, "read", { ...first, after: 0 }, 409);
    await call(d, "read", { ...second, after: 0 }, 409);
    const thirdFixture = await activate(third, selected3, a);
    const newMemberEvents = (await call(d, "read", { ...third, after: 0 }))
      .events;
    assert.equal(newMemberEvents.length, 1);
    assert.equal(newMemberEvents[0].welcome, thirdFixture.commit.welcome);
    assert.notEqual(newMemberEvents[0].welcome, secondFixture.commit.welcome);

    // Real account-bound step-up revoke immediately retires every generation
    // using that selected device. Account membership alone cannot recover keys.
    const beforeRevoke = await signed(c, "send", {
      ...third,
      receipt: randomUUID(),
      bytes: opaque(),
    });
    const revoke = await apps.get(c.ownerId)!.inject({
      method: "POST",
      url: "/api/secure-messages/mls/device/revoke",
      headers: { origin, "content-type": "application/json" },
      payload: { expectedOwnerId: c.ownerId, deviceId: c.deviceId },
    });
    assert.equal(revoke.statusCode, 200, revoke.body);
    assert.deepEqual(revoke.json(), { revoked: true });
    assert.equal((await api(c, "execute", beforeRevoke)).statusCode, 404);
    const replacement = await call(c1, "status", {});
    assert.deepEqual(replacement.restartFrom, third);
    assert.equal(replacement.state, "invalidated");
    assert.deepEqual(replacement.approvals, []);
    await call(c1, "request", request([a, c, d], third), 404);
    const selected4 = [a, c1, d];
    const intent4 = request(selected4, third);
    const fourth = await fresh(
      await call(c1, "request", intent4),
      third,
      c1,
      selected4,
      intent4,
    );
    // A block between other owners must still deny a third group member.
    await db.blockedUser.create({
      data: { blockerId: d.ownerId, blockedId: a.ownerId },
    });
    assert.equal(
      (await api(c1, "challenge", input(c1, "status", {}))).statusCode,
      404,
    );
    await db.blockedUser.deleteMany({
      where: { blockerId: d.ownerId, blockedId: a.ownerId },
    });
    const closed = await call(c1, "status", {});
    assert.equal(closed.state, "invalidated");
    assert.deepEqual(closed.restartFrom, fourth);

    assert.deepEqual(
      await db.message.findMany({
        where: { conversationId: group },
        select: { id: true, content: true },
      }),
      [{ id: ordinary.id, content: ordinary.content }],
    );
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: group } }))
        .plaintextWritesClosed,
      false,
    );

    // Upgrade a real v2 allocation on a private DM. Previously signed v2
    // operations and the older route are fenced after the V3 head transition.
    const legacyIntent = {
      peerDeviceId: b.deviceId,
      previous: null,
      receipt: randomUUID(),
    };
    const legacy = scopeOf(
      await call(a, "request", legacyIntent, 200, legacyDm, 2),
    );
    await call(a, "consent", legacy, 200, legacyDm, 2);
    await call(b, "consent", legacy, 200, legacyDm, 2);
    const v2Package = opaque();
    await call(
      b,
      "publishPackage",
      {
        ...legacy,
        bytes: v2Package,
        signature: await b.sign(
          JSON.stringify([
            "incommon:native-mls-dm-keypackage:v2",
            ...tuple(b),
            legacyDm,
            legacy.groupId,
            legacy.generation,
            legacy.rosterHash,
            v2Package,
          ]),
        ),
      },
      200,
      legacyDm,
      2,
    );
    await call(a, "claimPackage", legacy, 200, legacyDm, 2);
    const v2Commit = {
      ...legacy,
      receipt: randomUUID(),
      bytes: opaque(),
      welcome: opaque(),
    };
    assert.deepEqual(await call(a, "commit", v2Commit, 200, legacyDm, 2), {
      seq: 1,
    });
    await call(a, "confirm", { ...legacy, epoch: 1 }, 200, legacyDm, 2);
    await call(b, "confirm", { ...legacy, epoch: 1 }, 200, legacyDm, 2);
    const v2Message = { ...legacy, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(b, "send", v2Message, 200, legacyDm, 2), {
      seq: 2,
    });
    const pendingV2 = await signed(
      a,
      "read",
      { ...legacy, after: 0 },
      legacyDm,
      2,
    );
    const upgradeIntent = request([a, a1, b], legacy);
    const upgraded = await fresh(
      await call(a, "request", upgradeIntent, 200, legacyDm),
      legacy,
      a,
      [a, a1, b],
      upgradeIntent,
      legacyDm,
    );
    assert.equal(upgraded.generation, legacy.generation + 1);
    assert.equal((await api(a, "execute", pendingV2, 2)).statusCode, 404);
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, legacyDm), 2))
        .statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, legacyDm), 1))
        .statusCode,
      404,
    );
    const retiredV2 = await db.nativeMlsDmV2Generation.findUniqueOrThrow({
      where: {
        conversationId_generation: {
          conversationId: legacyDm,
          generation: legacy.generation,
        },
      },
    });
    assert.equal(retiredV2.state, "invalidated");
    const legacySuccessor = await activate(
      upgraded,
      [a, a1, b],
      a,
      { device: b, bytes: v2Package },
      legacyDm,
    );
    const legacyNewEvents = (
      await call(b, "read", { ...upgraded, after: 0 }, 200, legacyDm)
    ).events;
    assert.equal(legacyNewEvents.length, 1);
    assert.equal(legacyNewEvents[0].welcome, legacySuccessor.commit.welcome);
    assert.notEqual(legacyNewEvents[0].welcome, v2Commit.welcome);
    await call(
      b,
      "send",
      { ...upgraded, receipt: v2Message.receipt, bytes: opaque() },
      409,
      legacyDm,
    );
    const priorEvents = await db.nativeMlsDmV2Envelope.findMany({
      where: { conversationId: legacyDm, generation: legacy.generation },
      orderBy: { seq: "asc" },
    });
    assert.deepEqual(
      priorEvents.map((event) => event.bytes),
      [v2Commit.bytes, v2Message.bytes],
    );
    const v3FirstIntent = request([a, b], null);
    const v3First = await fresh(
      await call(a, "request", v3FirstIntent, 200, v3FirstDm),
      null,
      a,
      [a, b],
      v3FirstIntent,
      v3FirstDm,
    );
    assert.equal(v3First.generation, 1);
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, v3FirstDm), 1))
        .statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, v3FirstDm), 2))
        .statusCode,
      404,
    );
    await assert.rejects(
      db.nativeMlsDmGeneration.create({
        data: {
          conversationId: v3FirstDm,
          coordinatorDeviceId: a.deviceId,
          peerDeviceId: b.deviceId,
          groupId: "icmls_" + randomBytes(16).toString("hex"),
          rosterHash: hash("old-binary native v1 allocation fixture"),
        },
      }),
    );
    function staleV2Candidate(
      conversationId: string,
      generation: number,
      previous: Scope | null,
    ) {
      return {
        ...retiredV2,
        conversationId,
        generation,
        groupId: "icmls_" + randomBytes(16).toString("hex"),
        previousGeneration: previous?.generation ?? null,
        previousGroupId: previous?.groupId ?? null,
        previousRosterHash: previous?.rosterHash ?? null,
        rosterHash: hash("old-binary v2 allocation fixture " + randomUUID()),
        transitionReceipt: randomUUID(),
        state: "pending",
        epoch: 0,
        seq: 0,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 600000),
      };
    }
    const sameOwnerRevoke = await apps.get(a.ownerId)!.inject({
      method: "POST",
      url: "/api/secure-messages/mls/device/revoke",
      headers: { origin, "content-type": "application/json" },
      payload: { expectedOwnerId: a.ownerId, deviceId: a1.deviceId },
    });
    assert.equal(sameOwnerRevoke.statusCode, 200, sameOwnerRevoke.body);
    assert.equal(
      (await call(a, "status", {}, 200, legacyDm)).state,
      "invalidated",
    );
    assert.equal(
      (await api(a1, "challenge", input(a1, "status", {}, legacyDm)))
        .statusCode,
      404,
    );

    // Old binaries may know their own lower-version DB schema. Even a complete
    // formerly legal head transaction fails persistence after V3 allocation.
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.nativeMlsDmV2Generation.create({
          data: staleV2Candidate(v3FirstDm, 1, null),
        });
        await tx.nativeMlsDmV2Head.create({
          data: { conversationId: v3FirstDm, generation: 1 },
        });
      }),
    );
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.nativeMlsDmV2Generation.create({
          data: staleV2Candidate(legacyDm, legacy.generation + 1, legacy),
        });
        await tx.nativeMlsDmV2Head.update({
          where: { conversationId: legacyDm },
          data: { generation: legacy.generation + 1 },
        });
      }),
    );
    // Association with a separately-authorized project invalidates an
    // existing otherwise-private candidate, not merely future requests.
    const project = await db.project.create({
      data: {
        ownerId: a.ownerId,
        title: "Switching transport policy",
        conversationId: v3FirstDm,
        isPublic: false,
      },
    });
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, v3FirstDm))).statusCode,
      404,
    );
    await db.project.delete({ where: { id: project.id } });
    assert.equal(
      (await call(a, "status", {}, 200, v3FirstDm)).state,
      "invalidated",
    );
  },
);
