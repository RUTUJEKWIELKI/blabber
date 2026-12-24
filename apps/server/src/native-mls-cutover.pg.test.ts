import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "@blabber/api/routers/chat";
import { etap1Router } from "@blabber/api/routers/etap1";
import {
  initRealtimeRedis,
  subscribe,
  type RealtimeEvent,
} from "@blabber/api/lib/realtime";
import {
  queueGroupInvitations,
  respondToGroupInvitation,
} from "@blabber/api/lib/group-invitations";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

// Synthetic opaque MLS control-plane fixture, not a cryptographic browser
// acceptance test. Every legacy write/read uses real PostgreSQL and tRPC.
const run = process.env.RUN_NATIVE_MLS_CUTOVER_PG === "1";
const origin = "http://127.0.0.1:38331";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64url");
const opaque = () => randomBytes(48).toString("base64url");
const route = (v: 1 | 2 | 3) =>
  "/api/secure-messages/mls/conversation" + (v === 1 ? "" : "-v" + v) + "/";
type Action =
  | "status"
  | "request"
  | "consent"
  | "publishPackage"
  | "claimPackages"
  | "commit"
  | "read"
  | "confirm"
  | "send"
  | "approveCutover";
type Scope = { generation: number; groupId: string; rosterHash: string };
type Device = Awaited<ReturnType<typeof freshDevice>>;

async function freshDevice(ownerId = randomUUID(), accountUuid = randomUUID()) {
  const keys = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  return {
    ownerId,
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
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const ordered = (devices: Device[]) =>
  [...devices].sort(
    (a, b) => cmp(a.ownerId, b.ownerId) || cmp(a.deviceId, b.deviceId),
  );
function scopeOf(status: Scope): Scope {
  return {
    generation: status.generation,
    groupId: status.groupId,
    rosterHash: status.rosterHash,
  };
}
function activation(
  scope: Scope,
  groupStateTag: string,
  receipt = randomUUID(),
) {
  return {
    ...scope,
    epoch: 1,
    groupStateTag,
    expectedPlaintextWritesClosed: false,
    intent: "close-legacy-plaintext",
    receipt,
  };
}

test(
  "V3 native cutover requires independent live approvals, atomically fences actual ordinary writers and preserves the exact legacy archive ACL",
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

    // Keep this fixture's event observation in-process and independent of
    // external Redis or network configuration.
    initRealtimeRedis({});
    const db = createPrismaClient({ DATABASE_URL: url.href });
    const a = await freshDevice(),
      b = await freshDevice(),
      newcomer = await freshDevice();
    const a1 = await freshDevice(a.ownerId, a.accountUuid);
    const a2 = await freshDevice(a.ownerId, a.accountUuid);
    const users = [a, b, newcomer],
      devices = [a, a1, a2, b, newcomer];
    const ownerIds = users.map((u) => u.ownerId);
    const group = randomUUID(),
      competing = randomUUID(),
      bareClosed = randomUUID();
    const conversations = [group, competing, bareClosed];
    const sessions = new Map(users.map((u) => [u.ownerId, randomUUID()]));
    const apps = new Map<string, FastifyInstance>();
    const offApps = new Map<string, FastifyInstance>();
    t.after(async () => {
      await Promise.all(
        [...apps.values(), ...offApps.values()].map((app) => app.close()),
      );
      await db.messageMeta.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.participantSync.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.accountState.deleteMany({ where: { userId: { in: ownerIds } } });
      await db.conversation.deleteMany({
        where: { id: { in: conversations } },
      });
      await db.user.deleteMany({ where: { id: { in: ownerIds } } });
      await db.$disconnect();
    });

    await db.user.createMany({
      data: users.map((u) => ({
        id: u.ownerId,
        name: "Native cutover fixture",
        username: "f" + u.ownerId.slice(0, 8),
        email: u.ownerId + "@example.test",
        chatWhoCanInvite: "everyone",
      })),
    });
    await db.session.createMany({
      data: users.map((u) => ({
        id: sessions.get(u.ownerId)!,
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
    for (const id of conversations) {
      await db.conversation.create({
        data: {
          id,
          type: "group",
          createdById: a.ownerId,
          name: "Cutover fixture",
          plaintextWritesClosed: id === bareClosed,
          participants: {
            create: [a, b].map((u, i) => ({
              userId: u.ownerId,
              role: i ? "member" : "owner",
              status: "active",
            })),
          },
        },
      });
    }
    for (const u of users) {
      const app = Fastify(),
        off = Fastify();
      apps.set(u.ownerId, app);
      offApps.set(u.ownerId, off);
      const options = {
        db,
        origin,
        redis: null,
        session: async () => ({
          userId: u.ownerId,
          sessionId: sessions.get(u.ownerId)!,
        }),
      };
      registerNativeMlsDmPilot(app, options);
      registerNativeMlsDmV2Pilot(app, options);
      registerNativeMlsDmV3Pilot(app, { ...options, cutoverEnabled: true });
      registerNativeMlsDmV3Pilot(off, { ...options, cutoverEnabled: false });
    }
    const chat = (u: Device) =>
      chatRouter.createCaller({
        db,
        session: {
          user: { id: u.ownerId, username: "f" + u.ownerId.slice(0, 8) },
        },
      } as never);

    const sync = (u: Device) =>
      etap1Router.createCaller({
        db,
        session: {
          user: { id: u.ownerId, username: "f" + u.ownerId.slice(0, 8) },
        },
      } as never);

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
    function api(
      device: Device,
      endpoint: "challenge" | "execute",
      payload: object,
      options: {
        off?: boolean;
        version?: 1 | 2 | 3;
        headers?: Record<string, string>;
      } = {},
    ) {
      return (options.off ? offApps : apps).get(device.ownerId)!.inject({
        method: "POST",
        url: route(options.version ?? 3) + endpoint,
        payload,
        headers: {
          origin,
          "content-type": "application/json",
          ...options.headers,
        },
      });
    }
    async function signed(
      device: Device,
      action: Action,
      payload: object,
      conv = group,
      signer = device,
      off = false,
    ) {
      const selectors = input(device, action, payload, conv);
      const started = await api(device, "challenge", selectors, { off });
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
      assert.equal(offer.payloadDigest, selectors.payloadDigest);
      const transcript = JSON.stringify([
        "incommon:native-mls-operation:v3",
        action,
        origin,
        device.ownerId,
        offer.challengeId,
        device.deviceId,
        conv,
        offer.expiresAt,
        selectors.payloadDigest,
      ]);
      return {
        ...selectors,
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
      off = false,
    ) {
      const proof = await signed(device, action, payload, conv, device, off);
      const result = await api(device, "execute", proof, { off });
      assert.ok(
        (Array.isArray(expected) ? expected : [expected]).includes(
          result.statusCode,
        ),
        action +
          " expected " +
          expected +
          ": " +
          result.statusCode +
          " " +
          result.body,
      );
      assert.equal(result.headers["cache-control"], "private, no-store");
      if (result.statusCode !== 200) {
        await db.nativeMlsV3Challenge.deleteMany({
          where: { id: proof.challengeId },
        });
        assert.equal(result.json().events, undefined);
      }
      return result.json();
    }
    // Hold a real conflicting owner row while the same HTTP operation is in
    // flight. Release well within the server's bounded admission-only retry
    // window. No additional client request, receipt, or signature is made.
    async function withTransientOwnerLock<T>(
      owner: Device,
      operation: () => Promise<T>,
      beforeRelease?: () => Promise<void>,
    ): Promise<T> {
      let pending: Promise<T> | undefined;
      let settled = false;
      let startedAt = 0;
      await db.$transaction(
        async (tx) => {
          await tx.$queryRawUnsafe(
            'SELECT id FROM "user" WHERE id=$1 FOR UPDATE',
            owner.ownerId,
          );
          startedAt = performance.now();
          pending = operation();
          void pending.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await wait(150);
          assert.equal(
            settled,
            false,
            "admission must not settle while owner is locked",
          );
          await beforeRelease?.();
        },
        { timeout: 8000 },
      );
      assert.ok(pending);
      const result = await pending;
      assert.ok(
        performance.now() - startedAt >= 100,
        "must wait for actual lock release",
      );
      return result;
    }
    async function activateGroup(
      selected: Device[],
      previous: Scope | null,
      conv = group,
    ) {
      const coordinator = selected[0]!;
      const peers = ordered(selected).filter(
        (u) => u.deviceId !== coordinator.deviceId,
      );
      const request = {
        selectedDeviceIds: selected.map((u) => u.deviceId).sort(),
        receipt: randomUUID(),
        previous,
      };
      const pending = await call(coordinator, "request", request, 200, conv);
      const scope = scopeOf(pending);
      assert.equal(scope.generation, (previous?.generation ?? 0) + 1);
      assert.equal(pending.state, "pending");
      assert.deepEqual(pending.previous, previous);
      assert.deepEqual(pending.consentedDeviceIds, []);
      assert.deepEqual(pending.confirmedDeviceIds, []);
      for (const u of selected) await call(u, "consent", scope, 200, conv);
      for (const peer of peers) {
        const bytes = opaque();
        const signature = await peer.sign(
          JSON.stringify([
            "incommon:native-mls-dm-keypackage:v3",
            origin,
            peer.ownerId,
            peer.accountUuid,
            peer.deviceId,
            peer.bindingPublicKey,
            peer.mlsPublicKey,
            conv,
            scope.groupId,
            scope.generation,
            scope.rosterHash,
            bytes,
          ]),
        );
        await call(
          peer,
          "publishPackage",
          { ...scope, bytes, signature },
          200,
          conv,
        );
      }
      const claim = await call(coordinator, "claimPackages", scope, 200, conv);
      assert.equal(claim.packages.length, peers.length);
      const commit = {
        ...scope,
        receipt: randomUUID(),
        bytes: opaque(),
        welcome: opaque(),
      };
      assert.deepEqual(await call(coordinator, "commit", commit, 200, conv), {
        seq: 1,
      });
      const groupStateTag = hash(randomBytes(32));
      let status: any;
      for (const u of selected)
        status = await call(
          u,
          "confirm",
          { ...scope, epoch: 1, groupStateTag },
          200,
          conv,
        );
      assert.equal(status.state, "active");
      return { scope, groupStateTag, commit, status };
    }
    async function assertOpen(conv = group) {
      assert.equal(
        (await db.conversation.findUniqueOrThrow({ where: { id: conv } }))
          .plaintextWritesClosed,
        false,
      );
      assert.equal(
        await db.nativeMlsCutover.count({ where: { conversationId: conv } }),
        0,
      );
    }
    async function assertActivationProof(
      proof: any,
      device: Device,
      payload: object,
    ) {
      assert.equal(proof.deviceId, device.deviceId);
      assert.equal(proof.action, "approveCutover");
      assert.equal(proof.payload, JSON.stringify(payload));
      const transcript = JSON.parse(proof.transcript);
      assert.equal(transcript.length, 9);
      assert.deepEqual(transcript.slice(0, 4), [
        "incommon:native-mls-operation:v3",
        "approveCutover",
        origin,
        device.ownerId,
      ]);
      assert.equal(transcript[5], device.deviceId);
      assert.equal(transcript[6], group);
      assert.equal(transcript[8], hash(proof.payload));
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
          Buffer.from(proof.signature, "base64url"),
          Buffer.from(proof.transcript),
        ),
      );
    }

    const old = await chat(a).sendMessage({
      conversationId: group,
      content: "archive-cutover-canary https://example.test/native-history",
      clientMessageId: randomUUID(),
    });
    assert.equal(
      old.content,
      "archive-cutover-canary https://example.test/native-history",
    );
    assert.deepEqual(await chat(b).favoriteMessage({ messageId: old.id }), {
      favorite: true,
    });
    await sync(b).markDelivered({ conversationId: group });
    const deliveredBefore = await db.participantSync.findUniqueOrThrow({
      where: {
        conversationId_userId: { conversationId: group, userId: b.ownerId },
      },
    });
    assert.ok(deliveredBefore.lastDeliveredAt);
    const syncedBefore = await sync(a).syncState({ conversationId: group });
    assert.ok(
      syncedBefore.items.some(
        (row: { userId: string; lastDeliveredAt: string | null }) =>
          row.userId === b.ownerId && row.lastDeliveredAt !== null,
      ),
    );
    const original = await activateGroup([a, a1, b], null);
    const first = original.scope;
    const oldEncrypted = { ...first, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(a, "send", oldEncrypted), { seq: 2 });
    await assertOpen();
    assert.equal(original.status.plaintextWritesClosed, false);
    assert.equal(original.status.nativeCutover, null);
    assert.equal(original.status.cutoverAvailable, true);
    assert.equal(original.status.cutoverBlocked, null);

    // No valid approval can be invented by bypassing the route. An existing
    // legacy message also prevents a bare fence from becoming a native marker.
    await assert.rejects(
      db.conversation.update({
        where: { id: group },
        data: { plaintextWritesClosed: true },
      }),
    );
    await assert.rejects(
      db.nativeMlsCutover.create({
        data: {
          conversationId: group,
          ...first,
          groupStateTag: original.groupStateTag,
          archiveMemberIds: [a.ownerId, b.ownerId].sort(),
          archiveClosedAt: new Date(),
          activationDeviceIds: [a.deviceId, a1.deviceId, b.deviceId].sort(),
          activationReceiptIds: [randomUUID(), randomUUID(), randomUUID()],
        },
      }),
    );
    await assertOpen();
    const approvalA = activation(first, original.groupStateTag);
    const approvalA1 = activation(first, original.groupStateTag);
    const approvalB = activation(first, original.groupStateTag);
    const off = await call(a, "status", {}, 200, group, true);
    assert.equal(off.cutoverAvailable, false);
    assert.equal(
      (await call(a, "approveCutover", approvalA, 403, group, true)).error,
      "cutover_disabled",
    );
    await assertOpen();

    const wrongOrigin = await api(
      a,
      "challenge",
      input(a, "approveCutover", approvalA),
      { headers: { origin: "https://wrong.invalid" } },
    );
    assert.equal(wrongOrigin.statusCode, 403);
    assert.equal(
      (
        await api(
          newcomer,
          "challenge",
          input(newcomer, "approveCutover", approvalA),
        )
      ).statusCode,
      404,
    );
    await call(a2, "approveCutover", approvalA, 404);
    await call(
      a,
      "approveCutover",
      { ...approvalA, expectedPlaintextWritesClosed: true },
      400,
    );
    await call(
      a,
      "approveCutover",
      { ...approvalA, intent: "wrong_intent" },
      400,
    );
    await call(
      a,
      "approveCutover",
      { ...approvalA, groupStateTag: hash("wrong tag") },
      409,
    );
    await call(
      a,
      "approveCutover",
      { ...approvalA, rosterHash: hash("wrong roster") },
      409,
    );
    const forged = await signed(a1, "approveCutover", approvalA1, group, a);
    assert.equal((await api(a1, "execute", forged)).statusCode, 409);
    await db.nativeMlsV3Challenge.deleteMany({
      where: { id: forged.challengeId },
    });

    // Even a genuine device operation issued while the account was fresh
    // cannot close the ordinary thread after authoritative step-up ages out.
    const staleApproval = await signed(a, "approveCutover", approvalA);
    const sidA = sessions.get(a.ownerId)!;
    const oldSessionA = await db.session.findUniqueOrThrow({
      where: { id: sidA },
    });
    await db.session.update({
      where: { id: sidA },
      data: { createdAt: new Date(Date.now() - 3600_000) },
    });
    const staleResult = await api(a, "execute", staleApproval);
    assert.equal(staleResult.statusCode, 403, staleResult.body);
    assert.equal(staleResult.json().error, "step_up_required");
    await db.nativeMlsV3Challenge.deleteMany({
      where: { id: staleApproval.challengeId },
    });
    await db.session.update({
      where: { id: sidA },
      data: { createdAt: oldSessionA.createdAt },
    });

    // Existing ordinary membership/preference writers sometimes lock users
    // before acquiring a conversation. Native uses SKIP LOCKED instead of
    // deadlocking with that opposite acquisition order. Preserve the exact
    // one-shot proof for retry, since no closure intent was admitted.
    const approvalAChallengeFilter = {
      conversationId: group,
      deviceId: a.deviceId,
      sessionId: sidA,
      action: "approveCutover",
      payloadDigest: hash(JSON.stringify(approvalA)),
    };
    const challengesBefore = await db.nativeMlsV3Challenge.count({
      where: approvalAChallengeFilter,
    });
    const contended = await withTransientOwnerLock(a, () =>
      signed(a, "approveCutover", approvalA),
    );
    assert.equal(
      await db.nativeMlsV3Challenge.count({ where: approvalAChallengeFilter }),
      challengesBefore + 1,
      "retrying challenge acquisition creates exactly one original challenge",
    );
    await assertOpen();
    await db.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(
          'SELECT id FROM "user" WHERE id=$1 FOR UPDATE',
          a.ownerId,
        );
        const refused = await api(a, "execute", contended);
        assert.equal(refused.statusCode, 409, refused.body);
        assert.equal(refused.json().error, "retry_required");
        assert.ok(
          await tx.nativeMlsV3Challenge.findUnique({
            where: { id: contended.challengeId },
          }),
        );
        assert.equal(
          await tx.nativeMlsCutoverApproval.count({
            where: { conversationId: group },
          }),
          0,
        );
        assert.equal(
          await tx.nativeMlsCutover.count({ where: { conversationId: group } }),
          0,
        );
        await tx.$queryRawUnsafe(
          'SELECT id FROM "conversation" WHERE id=$1 FOR UPDATE',
          group,
        );
      },
      { timeout: 8000 },
    );
    // The earlier proof remains valid after sustained contention. This time
    // release a transient lock within the server retry window and require a
    // single successful execution with the unchanged signed proof.
    const contendedRetry = await withTransientOwnerLock(a, () =>
      api(a, "execute", contended),
    );
    assert.equal(contendedRetry.statusCode, 200, contendedRetry.body);
    const aApproved = contendedRetry.json();
    assert.equal(
      await db.nativeMlsV3Challenge.findUnique({
        where: { id: contended.challengeId },
      }),
      null,
    );
    assert.deepEqual(aApproved.activationApprovedDeviceIds, [a.deviceId]);
    await assertActivationProof(aApproved.activationApprovals[0], a, approvalA);
    assert.equal(
      aApproved.activationApprovals[0].signature,
      contended.signature,
    );
    assert.equal(
      JSON.parse(aApproved.activationApprovals[0].transcript)[4],
      contended.challengeId,
    );
    assert.equal(
      await db.nativeMlsCutoverApproval.count({
        where: { conversationId: group },
      }),
      1,
      "transient execute contention never records duplicate approval",
    );
    const aReceipts = await db.nativeMlsCutoverReceipt.findMany({
      where: { conversationId: group, deviceId: a.deviceId },
    });
    assert.deepEqual(
      aReceipts.map((row) => row.receipt),
      [approvalA.receipt],
    );
    assert.equal(
      await db.nativeMlsV3Challenge.count({ where: approvalAChallengeFilter }),
      challengesBefore,
      "only the original challenge was consumed",
    );
    assert.equal((await api(a, "execute", contended)).statusCode, 409);
    const aRetry = await call(a, "approveCutover", approvalA);
    assert.deepEqual(aRetry.activationApprovals, aApproved.activationApprovals);
    const abApproved = await call(b, "approveCutover", approvalB);
    assert.deepEqual(
      [...abApproved.activationApprovedDeviceIds].sort(),
      [a.deviceId, b.deviceId].sort(),
    );
    await assertOpen();

    // An expired approving session ceases to count, even if its device is still
    // an enrolled MLS leaf. A separate leaf of the same owner is not consent.
    const sidB = sessions.get(b.ownerId)!;
    const lostSession = await signed(b, "approveCutover", approvalB);
    const originalBApproval =
      await db.nativeMlsCutoverApproval.findUniqueOrThrow({
        where: {
          conversationId_generation_deviceId: {
            conversationId: group,
            generation: first.generation,
            deviceId: b.deviceId,
          },
        },
      });
    // Admission may not replay a stale authorization snapshot after retrying.
    // Expire B's authoritative session on a separate DB transaction while A's
    // owner lock prevents B's exact signed approval from being admitted.
    const expiredDuringRetry = await withTransientOwnerLock(
      a,
      () => api(b, "execute", lostSession),
      async () => {
        await db.session.update({
          where: { id: sidB },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
      },
    );
    assert.equal(expiredDuringRetry.statusCode, 401, expiredDuringRetry.body);
    assert.equal(expiredDuringRetry.json().error, "session_required");
    assert.ok(
      await db.nativeMlsV3Challenge.findUnique({
        where: { id: lostSession.challengeId },
      }),
    );
    assert.deepEqual(
      await db.nativeMlsCutoverApproval.findUniqueOrThrow({
        where: {
          conversationId_generation_deviceId: {
            conversationId: group,
            generation: first.generation,
            deviceId: b.deviceId,
          },
        },
      }),
      originalBApproval,
    );
    const a1Approved = await call(a1, "approveCutover", approvalA1);
    assert.deepEqual(
      [...a1Approved.activationApprovedDeviceIds].sort(),
      [a.deviceId, a1.deviceId].sort(),
    );
    await assertOpen();
    const freshSidB = randomUUID();
    await db.session.create({
      data: {
        id: freshSidB,
        userId: b.ownerId,
        token: randomUUID(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    sessions.set(b.ownerId, freshSidB);
    assert.equal(
      (await call(b, "approveCutover", approvalB, 409)).error,
      "cutover_approval_expired",
    );

    const hints = new Map(
      users.map((user) => [user.ownerId, [] as RealtimeEvent[]]),
    );
    const stopHints = users.map((user) =>
      subscribe(user.ownerId, (event) => {
        if (event.type === "native-mls-hint")
          hints.get(user.ownerId)!.push(event);
      }),
    );
    t.after(() => stopHints.forEach((stop) => stop()));
    function assertHints(count: number) {
      const firstOwner = hints.get(a.ownerId)!;
      const secondOwner = hints.get(b.ownerId)!;
      assert.equal(firstOwner.length, count);
      assert.deepEqual(secondOwner, firstOwner);
      assert.deepEqual(hints.get(newcomer.ownerId), []);
      for (const hint of firstOwner) {
        assert.deepEqual(Object.keys(hint).sort(), ["id", "type"]);
        assert.equal(hint.type, "native-mls-hint");
        assert.match(hint.id!, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      }
      assert.equal(new Set(firstOwner.map((hint) => hint.id)).size, count);
    }
    const finalB = activation(first, original.groupStateTag);
    // Outstanding upload grants cannot be shortened away and must prevent
    // ordinary closure until their server-side lease actually expires.
    const uploadLease = new Date(Date.now() + 4500);
    await db.conversation.update({
      where: { id: group },
      data: { legacyChatUploadUntil: uploadLease },
    });
    const leased = await call(a, "status", {});
    assert.equal(leased.cutoverBlocked, "pending_legacy_writes");
    assert.equal(
      (await call(b, "approveCutover", finalB, 409)).error,
      "pending_legacy_writes",
    );
    await assertOpen();
    await assert.rejects(
      db.conversation.update({
        where: { id: group },
        data: { legacyChatUploadUntil: null },
      }),
    );
    await wait(Math.max(0, uploadLease.getTime() - Date.now() + 100));

    const scheduled = await chat(a).sendMessage({
      conversationId: group,
      content: "scheduled-archive-cutover",
      scheduledAt: new Date(Date.now() + 60000),
      clientMessageId: randomUUID(),
    });
    assert.equal(
      (await call(b, "approveCutover", finalB, 409)).error,
      "pending_legacy_writes",
    );
    await assertOpen();
    await db.message.update({
      where: { id: scheduled.id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
    assert.equal(
      (await call(b, "approveCutover", finalB, 409)).error,
      "pending_legacy_writes",
    ); // due but publication receipt missing
    await assertOpen();
    await db.messageMeta.upsert({
      where: { messageId: scheduled.id },
      create: {
        messageId: scheduled.id,
        conversationId: group,
        senderId: a.ownerId,
        publishedAt: new Date(),
      },
      update: { publishedAt: new Date() },
    });

    // Force both real lock orderings: a legacy write owns the parent lock,
    // authenticated activation queues behind it, and a later actual tRPC writer
    // queues behind closure. No timing-only assertion of a race is sufficient.
    // Rejected/rolled-back approvals must not publish a wakeup.
    assertHints(0);
    const finalProof = await signed(b, "approveCutover", finalB);
    let closing!: ReturnType<typeof api>;
    let tooLate!: Promise<unknown>;
    let lastLegacyId = "";
    await db.$transaction(
      async (tx) => {
        const oldWriter = await tx.message.create({
          data: {
            conversationId: group,
            senderId: a.ownerId,
            content: "last-serialized-archive-cutover",
          },
        });
        lastLegacyId = oldWriter.id;
        await tx.messageMeta.create({
          data: {
            messageId: oldWriter.id,
            conversationId: group,
            senderId: a.ownerId,
            publishedAt: new Date(),
          },
        });
        const blockedCount = async () =>
          (
            await db.$queryRawUnsafe<{ count: number }[]>(
              "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND cardinality(pg_blocking_pids(pid))>0",
            )
          )[0]!.count;
        const waitForBlocked = async (count: number) => {
          const deadline = Date.now() + 3500;
          while ((await blockedCount()) < count && Date.now() < deadline)
            await wait(10);
          assert.ok(
            (await blockedCount()) >= count,
            "contender did not reach actual parent lock",
          );
        };
        closing = api(b, "execute", finalProof);
        await waitForBlocked(1);
        tooLate = assert.rejects(
          chat(a).sendMessage({
            conversationId: group,
            content: "late-plaintext-must-not-persist",
            clientMessageId: randomUUID(),
          }),
        );
        await waitForBlocked(2);
        // The approved operation is still waiting for the ordinary parent
        // lock. No realtime broadcast before its own transaction commits.
        assertHints(0);
      },
      { timeout: 8000 },
    );
    const closed = await closing;
    assert.equal(closed.statusCode, 200, closed.body);
    await tooLate;
    assert.equal(closed.json().plaintextWritesClosed, true);
    assertHints(1);
    const cutover = await db.nativeMlsCutover.findUniqueOrThrow({
      where: { conversationId: group },
    });
    assert.deepEqual(scopeOf(cutover), first);
    assert.equal(cutover.groupStateTag, original.groupStateTag);
    assert.deepEqual(
      [...cutover.archiveMemberIds].sort(),
      [a.ownerId, b.ownerId].sort(),
    );
    assert.deepEqual(
      [...cutover.activationDeviceIds].sort(),
      [a.deviceId, a1.deviceId, b.deviceId].sort(),
    );
    assert.equal(
      await db.message.count({ where: { conversationId: group } }),
      3,
    );
    assert.equal(
      await db.message.count({
        where: {
          conversationId: group,
          content: "late-plaintext-must-not-persist",
        },
      }),
      0,
    );
    assert.ok(lastLegacyId);

    const proofRows = await db.nativeMlsCutoverApproval.findMany({
      where: { conversationId: group, generation: first.generation },
    });
    assert.equal(proofRows.filter((p) => p.sessionId === freshSidB).length, 1);
    const finalApprovalReceipts = new Map([
      [a.deviceId, approvalA.receipt],
      [a1.deviceId, approvalA1.receipt],
      [b.deviceId, finalB.receipt],
    ]);
    assert.deepEqual(
      cutover.activationReceiptIds,
      cutover.activationDeviceIds.map((id) => finalApprovalReceipts.get(id)),
    );
    assert.ok(
      await db.nativeMlsCutoverReceipt.findUnique({
        where: {
          conversationId_generation_receipt: {
            conversationId: group,
            generation: first.generation,
            receipt: approvalB.receipt,
          },
        },
      }),
    );
    assert.equal(proofRows.length, 3);
    await assert.rejects(
      db.nativeMlsCutoverApproval.delete({
        where: {
          conversationId_generation_deviceId: {
            conversationId: group,
            generation: first.generation,
            deviceId: b.deviceId,
          },
        },
      }),
    );
    assert.equal((await api(b, "execute", finalProof)).statusCode, 409);
    const repeated = await call(b, "approveCutover", finalB);
    assert.equal(repeated.plaintextWritesClosed, true);
    const flagOffAck = await call(
      b,
      "approveCutover",
      finalB,
      200,
      group,
      true,
    );
    assert.equal(flagOffAck.plaintextWritesClosed, true);
    assertHints(1); // exact current-generation finalized ACK has no mutation
    assert.deepEqual(
      await db.nativeMlsCutover.findUniqueOrThrow({
        where: { conversationId: group },
      }),
      cutover,
    );

    // Actual normal API/old binary SQL writers are fenced irreversibly. The
    // existing history remains server-readable, explicitly not E2EE.
    const detail = await chat(a).getConversation({ conversationId: group });
    assert.equal(detail.plaintextWritesClosed, true);
    assert.equal(detail.transport, "native");
    assert.equal(detail.legacyArchiveVisible, true);
    assert.deepEqual(
      (await chat(b).listFavorites()).items.map((row: any) => row.id),
      [old.id],
    );
    assert.deepEqual(await chat(b).unreadCount(), { count: 3 });
    assert.deepEqual(await sync(b).syncState({ conversationId: group }), {
      items: [],
    });
    await sync(b).markDelivered({ conversationId: group });
    assert.deepEqual(
      await db.participantSync.findUniqueOrThrow({
        where: {
          conversationId_userId: { conversationId: group, userId: b.ownerId },
        },
      }),
      deliveredBefore,
    );
    await assert.rejects(chat(b).favoriteMessage({ messageId: scheduled.id }));
    const archived = await chat(b).messages({ conversationId: group });
    assert.deepEqual(
      archived.items.map((row: any) => row.id).sort(),
      [old.id, scheduled.id, lastLegacyId].sort(),
    );
    assert.ok(
      (
        await chat(b).searchMessages({
          conversationId: group,
          query: "archive-cutover",
        })
      ).items.length >= 2,
    );
    await assert.rejects(
      chat(a).sendMessage({
        conversationId: group,
        content: "legacy text denied",
      }),
    );
    await assert.rejects(
      chat(a).editMessage({ messageId: old.id, content: "legacy edit denied" }),
    );
    await assert.rejects(
      chat(a).sendMessage({
        conversationId: group,
        content: "legacy scheduler denied",
        scheduledAt: new Date(Date.now() + 60000),
      }),
    );
    for (const attempt of [
      () =>
        db.message.create({
          data: {
            conversationId: group,
            senderId: a.ownerId,
            content: "stale writer",
          },
        }),
      () =>
        db.message.update({
          where: { id: old.id },
          data: { content: "stale edit" },
        }),
      () =>
        db.messageMeta.create({
          data: {
            messageId: randomUUID(),
            conversationId: group,
            senderId: a.ownerId,
            mediaKey: "synthetic",
          },
        }),
      () =>
        db.messageReaction.create({
          data: { messageId: old.id, userId: b.ownerId, emoji: "👍" },
        }),
      () =>
        db.conversation.update({
          where: { id: group },
          data: { plaintextWritesClosed: false },
        }),
      () =>
        db.conversation.update({
          where: { id: group },
          data: { legacyChatUploadUntil: new Date(Date.now() + 60000) },
        }),
      () =>
        db.nativeMlsCutover.update({
          where: { conversationId: group },
          data: { archiveMemberIds: [newcomer.ownerId] },
        }),
      () => db.nativeMlsCutover.delete({ where: { conversationId: group } }),
      () => db.secureConversation.create({ data: { conversationId: group } }),
    ])
      await assert.rejects(attempt());
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}), { version: 1 }))
        .statusCode,
      404,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}), { version: 2 }))
        .statusCode,
      404,
    );
    const afterFence = { ...first, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(a, "send", afterFence), { seq: 3 });
    assertHints(2);
    assert.deepEqual(await call(a, "send", afterFence), { seq: 3 });
    await call(a, "send", { ...afterFence, bytes: opaque() }, 409);
    assertHints(2); // exact retries and rejected altered receipts never announce
    stopHints.forEach((stop) => stop());

    // A legitimately accepted new group member never receives the original
    // plaintext archive or old encrypted-generation contents. New V3 generation
    // retains the irreversible fence and needs all fresh approvals/readiness.
    const preJoin = await signed(a, "approveCutover", approvalA);
    await db.$transaction((tx) =>
      queueGroupInvitations(tx, group, a.ownerId, [newcomer.ownerId]),
    );
    const invitation = await db.conversationJoinRequest.findUniqueOrThrow({
      where: {
        conversationId_recipientId: {
          conversationId: group,
          recipientId: newcomer.ownerId,
        },
      },
    });
    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, newcomer.ownerId, invitation.id, "accept"),
      ),
      { conversationId: group },
    );
    const joined = await chat(newcomer).getConversation({
      conversationId: group,
    });
    assert.equal(joined.plaintextWritesClosed, true);
    assert.equal(joined.transport, "native");
    assert.equal(joined.legacyArchiveVisible, false);
    assert.deepEqual(await chat(newcomer).listFavorites(), { items: [] });
    assert.deepEqual(await chat(newcomer).unreadCount(), { count: 0 });
    assert.deepEqual(
      await sync(newcomer).syncState({ conversationId: group }),
      { items: [] },
    );
    await assert.rejects(chat(newcomer).favoriteMessage({ messageId: old.id }));
    assert.deepEqual(
      (await chat(newcomer).gallery({ conversationId: group, kind: "links" }))
        .items,
      [],
    );
    assert.ok(
      (await chat(a).gallery({ conversationId: group, kind: "links" })).items
        .length > 0,
    );
    assert.deepEqual(
      (await chat(newcomer).messages({ conversationId: group })).items,
      [],
    );
    assert.deepEqual(
      (
        await chat(newcomer).searchMessages({
          conversationId: group,
          query: "archive-cutover",
        })
      ).items,
      [],
    );
    const summary = (await chat(newcomer).listConversations()).items.find(
      (row) => row.id === group,
    )!;
    assert.equal(summary.transport, "native");
    assert.equal(summary.legacyArchiveVisible, false);
    assert.equal(summary.lastMessage, null);
    assert.equal(summary.unreadCount, 0);
    assert.equal(summary.lastMessageAt, null);
    const retired = await call(a, "status", {});
    assert.equal(retired.state, "invalidated");
    assert.equal(retired.plaintextWritesClosed, true);
    assert.deepEqual(retired.restartFrom, first);
    const successor = await activateGroup([a, a1, b, newcomer], first);
    assert.equal(successor.status.plaintextWritesClosed, true);
    assert.equal(successor.status.cutoverAvailable, false);
    assert.deepEqual(scopeOf(successor.status.nativeCutover), first);
    assert.ok(
      [404, 409].includes((await api(a, "execute", preJoin)).statusCode),
    );
    await call(newcomer, "read", { ...first, after: 0 }, 409);
    const newEvents = (
      await call(newcomer, "read", { ...successor.scope, after: 0 })
    ).events;
    assert.equal(newEvents.length, 1);
    assert.equal(newEvents[0].welcome, successor.commit.welcome);
    assert.notEqual(newEvents[0].welcome, original.commit.welcome);
    assert.deepEqual(
      await call(newcomer, "send", {
        ...successor.scope,
        receipt: randomUUID(),
        bytes: opaque(),
      }),
      { seq: 2 },
    );
    await assert.rejects(
      chat(newcomer).sendMessage({
        conversationId: group,
        content: "plaintext fallback denied to new member",
      }),
    );
    assert.deepEqual(
      (await chat(newcomer).messages({ conversationId: group })).items,
      [],
    );
    assert.deepEqual(
      await db.nativeMlsCutover.findUniqueOrThrow({
        where: { conversationId: group },
      }),
      cutover,
    );
    // Current ACLs can only narrow the immutable original audience. A block
    // or deactivation hides old favorites, results, previews and unread
    // totals even when the viewer still appears in the historical roster.
    async function denyArchive(viewer: Device) {
      const current = await chat(viewer).getConversation({
        conversationId: group,
      });
      assert.equal(current.transport, "native");
      assert.equal(current.legacyArchiveVisible, false);
      assert.deepEqual(
        (await chat(viewer).messages({ conversationId: group })).items,
        [],
      );
      assert.deepEqual(
        (
          await chat(viewer).searchMessages({
            conversationId: group,
            query: "archive-cutover",
          })
        ).items,
        [],
      );
      assert.deepEqual(
        (await chat(viewer).gallery({ conversationId: group, kind: "links" }))
          .items,
        [],
      );
      assert.deepEqual((await chat(viewer).listFavorites()).items, []);
      assert.deepEqual(await chat(viewer).unreadCount(), { count: 0 });
      const row = (await chat(viewer).listConversations()).items.find(
        (item) => item.id === group,
      )!;
      assert.equal(row.lastMessage, null);
      assert.equal(row.unreadCount, 0);
    }
    await db.blockedUser.create({
      data: { blockerId: b.ownerId, blockedId: a.ownerId },
    });
    await denyArchive(a);
    await denyArchive(b);
    await db.blockedUser.deleteMany({
      where: { blockerId: b.ownerId, blockedId: a.ownerId },
    });
    assert.equal(
      (await chat(b).getConversation({ conversationId: group }))
        .legacyArchiveVisible,
      true,
    );
    assert.deepEqual(
      (await chat(b).listFavorites()).items.map((row: any) => row.id),
      [old.id],
    );
    await db.accountState.create({
      data: { userId: b.ownerId, deactivatedAt: new Date() },
    });
    await denyArchive(b);
    await db.accountState.update({
      where: { userId: b.ownerId },
      data: { deactivatedAt: null },
    });
    assert.equal(
      (await chat(b).getConversation({ conversationId: group }))
        .legacyArchiveVisible,
      true,
    );
    assert.equal((await call(a, "status", {})).state, "invalidated"); // no old MLS revival
    await db.conversationParticipant.update({
      where: {
        conversationId_userId: { conversationId: group, userId: b.ownerId },
      },
      data: { status: "removed", leftAt: new Date() },
    });
    await assert.rejects(chat(b).messages({ conversationId: group }));
    assert.deepEqual(
      (await chat(b).searchMessages({ query: "archive-cutover" })).items,
      [],
    );
    assert.equal(
      (await chat(a).getConversation({ conversationId: group }))
        .legacyArchiveVisible,
      true,
    );
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: group } }))
        .plaintextWritesClosed,
      true,
    );

    // A different existing competing transport must never be silently
    // relabeled as native. The ordinary candidate remains uncut.
    const alternate = await activateGroup([a, b], null, competing);
    await db.secureConversation.create({ data: { conversationId: competing } });
    const conflict = await call(a, "status", {}, 200, competing);
    assert.equal(conflict.cutoverAvailable, false);
    assert.equal(conflict.cutoverBlocked, "competing_transport");
    assert.equal(
      (
        await call(
          a,
          "approveCutover",
          activation(alternate.scope, alternate.groupStateTag),
          409,
          competing,
        )
      ).error,
      "competing_transport",
    );
    await assertOpen(competing);
    // Closed is not synonymous with native-encrypted. An old binary's bare
    // fence cannot be claimed by an unrelated V3 conversation generation.
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, bareClosed)))
        .statusCode,
      404,
    );
    assert.equal(
      await db.nativeMlsCutover.count({
        where: { conversationId: bareClosed },
      }),
      0,
    );
  },
);
