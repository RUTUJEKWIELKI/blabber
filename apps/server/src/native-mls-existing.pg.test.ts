import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "@blabber/api/routers/chat";
import { etap1Router } from "@blabber/api/routers/etap1";
import { initRealtimeRedis } from "@blabber/api/lib/realtime";
import {
  queueGroupInvitations,
  respondToGroupInvitation,
} from "@blabber/api/lib/group-invitations";
import { publishDueMessages, cleanupExpired } from "@blabber/api/lib/worker";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";
import {
  registerNativeMlsDmV3Pilot,
  lockNativeMlsV3Scope,
  requireCurrentNativeMlsV3Media,
} from "./native-mls-dm-v3";

// Native existing mandatory policy is a real PostgreSQL and tRPC integration test.
// Opaque control-plane MLS records here are not cryptographic browser acceptance.
const run = process.env.RUN_NATIVE_MLS_EXISTING_PG === "1";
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
  "existing mandatory freeze atomically fences historical private writers and keeps explicitly marked plaintext archives and scheduled drafts separate",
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
    initRealtimeRedis({});
    const db = createPrismaClient({ DATABASE_URL: url.href });
    const a = await freshDevice(),
      b = await freshDevice(),
      c = await freshDevice(),
      d = await freshDevice(),
      e = await freshDevice();
    const users = [a, b, c, d, e];
    const ownerIds = users.map((u) => u.ownerId);
    const sessions = new Map(users.map((u) => [u.ownerId, randomUUID()]));
    const apps = new Map<string, FastifyInstance>();
    const offApps = new Map<string, FastifyInstance>();
    const conversations: string[] = [];
    const projects: string[] = [];
    const matrixEnv = process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = "false";
    t.after(async () => {
      if (matrixEnv === undefined)
        delete process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
      else process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = matrixEnv;
      await Promise.all(
        [...apps.values(), ...offApps.values()].map((app) => app.close()),
      );
      await db.$transaction(async (tx) => {
        await tx.project.deleteMany({ where: { id: { in: projects } } });
        await tx.conversation.deleteMany({
          where: { createdById: { in: ownerIds } },
        });
      });
      await db.messageMeta.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.participantSync.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.accountState.deleteMany({ where: { userId: { in: ownerIds } } });
      await db.user.deleteMany({ where: { id: { in: ownerIds } } });
      await db.$disconnect();
    });
    await db.user.createMany({
      data: users.map((u) => ({
        id: u.ownerId,
        name: "Native required fixture",
        username: "r" + u.ownerId.slice(0, 8),
        email: u.ownerId + "@example.test",
        chatWhoCanInvite: "everyone",
        chatWhoCanMessage: "everyone",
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
      data: users.map((u) => ({
        id: u.deviceId,
        ownerId: u.ownerId,
        bindingPublicKey: u.bindingPublicKey,
        claimedMlsPublicKey: u.mlsPublicKey,
      })),
    });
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
    const ctx = (u: Device, nativePrivateChatRequired = false) => ({
      db,
      nativePrivateChatRequired,
      session: {
        user: { id: u.ownerId, username: "r" + u.ownerId.slice(0, 8) },
      },
    });
    const chat = (u: Device, required = false) =>
      chatRouter.createCaller(ctx(u, required) as never);
    const sync = (u: Device) =>
      etap1Router.createCaller({
        db,
        session: {
          user: { id: u.ownerId, username: "r" + u.ownerId.slice(0, 8) },
        },
      } as never);
    function input(
      device: Device,
      action: Action,
      payload: object,
      conv: string,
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
      conv: string,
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
      expected: number | number[],
      conv: string,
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
    async function activateGroup(
      selected: Device[],
      previous: Scope | null,
      conv: string,
      nativeRequiredLegacyPolicy?: {
        policyId: string;
        archiveClosedAt: string;
      },
    ) {
      const coordinator = selected[0]!;
      const peers = ordered(selected).filter(
        (u) => u.deviceId !== coordinator.deviceId,
      );
      const request = {
        selectedDeviceIds: selected.map((u) => u.deviceId).sort(),
        receipt: randomUUID(),
        previous,
        ...(nativeRequiredLegacyPolicy ? { nativeRequiredLegacyPolicy } : {}),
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
      for (const [index, u] of selected.entries()) {
        status = await call(
          u,
          "confirm",
          { ...scope, epoch: 1, groupStateTag },
          200,
          conv,
        );
        if (index + 1 < selected.length) {
          assert.equal(status.state, "quarantined");
          await call(
            coordinator,
            "send",
            { ...scope, receipt: randomUUID(), bytes: opaque() },
            409,
            conv,
          );
        }
      }
      assert.equal(status.state, "active");
      return { scope, groupStateTag, commit, status };
    }

    async function createThread(
      members: Device[],
      data: Record<string, unknown> = {},
    ) {
      const id = randomUUID();
      conversations.push(id);
      await db.conversation.create({
        data: {
          id,
          type: "group",
          name: "Historical fixture",
          createdById: members[0]!.ownerId,
          ...data,
          participants: {
            create: members.map((m, i) => ({
              userId: m.ownerId,
              role: i ? "member" : "owner",
              status: "active",
            })),
          },
        },
      });
      return id;
    }
    const historical = await createThread([a, b]);
    const historicalDm = await createThread([a, c], { type: "dm" });
    const otherLegacy = await createThread([b, d]);
    const matrix = await createThread([b, e], {
      type: "dm",
      plaintextWritesClosed: true,
      secureConversation: { create: {} },
    });
    const publicChannel = await createThread([a, b], {
      type: "channel",
      isPublic: true,
    });
    const space = await db.space.create({
      data: { name: "Existing fixture space", ownerId: a.ownerId },
    });
    const spaceGroup = await createThread([a, b], { spaceId: space.id });
    const projectGroup = await createThread([a, b]);
    const project = await db.project.create({
      data: {
        ownerId: a.ownerId,
        title: "Existing project",
        conversationId: projectGroup,
        members: { create: { userId: a.ownerId, role: "owner" } },
      },
    });
    projects.push(project.id);
    const initial = await chat(a).sendMessage({
      conversationId: historical,
      content: "historical plaintext visible only to existing audience",
      clientMessageId: randomUUID(),
    });
    const dmMessage = await chat(c).sendMessage({
      conversationId: historicalDm,
      content: "historical DM archive",
      clientMessageId: randomUUID(),
    });
    const otherMessage = await chat(b).sendMessage({
      conversationId: otherLegacy,
      content: "historical unrelated group archive",
      clientMessageId: randomUUID(),
    });
    await assert.rejects(
      chat(e).getConversation({ conversationId: historical }),
    );
    assert.deepEqual(await chat(b).favoriteMessage({ messageId: initial.id }), {
      favorite: true,
    });
    // A genuinely active experimental MLS generation must not be relabelled
    // as the mandatory group. Its ciphertext and activation proofs remain scoped.
    const oldNative = await activateGroup([a, b], null, historical);
    const oldEncrypted = {
      ...oldNative.scope,
      receipt: randomUUID(),
      bytes: opaque(),
    };
    assert.deepEqual(await call(a, "send", oldEncrypted, 200, historical), {
      seq: 2,
    });
    const oldProof = await signed(
      a,
      "send",
      { ...oldNative.scope, receipt: randomUUID(), bytes: opaque() },
      historical,
    );
    const directOldEnvelope = () =>
      db.nativeMlsV3Envelope.create({
        data: {
          conversationId: historical,
          generation: oldNative.scope.generation,
          seq: 3,
          deviceId: a.deviceId,
          receipt: randomUUID(),
          kind: "application",
          bytes: opaque(),
        },
      });

    const historicalCutover = await createThread([a, d]);
    const approvedNative = await activateGroup([a, d], null, historicalCutover);
    for (const member of [a, d])
      await call(
        member,
        "approveCutover",
        activation(approvedNative.scope, approvedNative.groupStateTag),
        200,
        historicalCutover,
      );
    const approvedMarker = await db.nativeMlsCutover.findUniqueOrThrow({
      where: { conversationId: historicalCutover },
    });
    const oversized = await createThread([a, b, c, d, e]);
    const oversizedMessage = await chat(a).sendMessage({
      conversationId: oversized,
      content: "all five original members retain read-only archive access",
      clientMessageId: randomUUID(),
    });
    const evicteeGroup = await createThread([a, b, c]);
    const evicteeMessage = await chat(a).sendMessage({
      conversationId: evicteeGroup,
      content: "not available to a removed then rejoined member",
      clientMessageId: randomUUID(),
    });
    await db.user.update({
      where: { id: d.ownerId },
      data: { chatWhoCanMessage: "nobody" },
    });
    const requested = await chat(a).createDm({ userId: d.ownerId });
    conversations.push(requested.conversationId);
    assert.equal(requested.requestPending, true);
    const pendingDm = requested.conversationId;
    const pendingDmMessage = await chat(a).sendMessage({
      conversationId: pendingDm,
      content: "old requested DM plaintext",
      clientMessageId: randomUUID(),
    });
    await db.$transaction((tx) =>
      queueGroupInvitations(tx, otherLegacy, b.ownerId, [e.ownerId]),
    );
    const pendingInvite = await db.conversationJoinRequest.findUniqueOrThrow({
      where: {
        conversationId_recipientId: {
          conversationId: otherLegacy,
          recipientId: e.ownerId,
        },
      },
    });

    const futureAt = new Date(Date.now() + 3600_000);
    const future = await chat(a).sendMessage({
      conversationId: historical,
      content: "sender-only future schedule",
      scheduledAt: futureAt,
      clientMessageId: randomUUID(),
    });
    await db.message.update({
      where: { id: future.id },
      data: {
        mediaType: "image",
        mediaName: "fixture-draft.png",
        mediaUrl: "https://example.test/never-fetch-private-held.png",
      },
    });
    const due = await chat(b).sendMessage({
      conversationId: historical,
      content: "sender-only due but unpublished schedule",
      scheduledAt: futureAt,
      clientMessageId: randomUUID(),
    });
    const published = await chat(a).sendMessage({
      conversationId: historical,
      content: "previously published scheduled history",
      scheduledAt: futureAt,
      clientMessageId: randomUUID(),
    });
    await db.message.update({
      where: { id: published.id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
    assert.equal(await publishDueMessages(db, new Date(), () => undefined), 1);
    assert.ok(
      (
        await db.messageMeta.findUniqueOrThrow({
          where: { messageId: published.id },
        })
      ).publishedAt,
    );
    await db.message.update({
      where: { id: due.id },
      data: {
        scheduledAt: new Date(Date.now() - 1000),
        expiresAt: new Date(Date.now() + 500),
      },
    });
    for (const messageId of [future.id, due.id])
      assert.equal(
        (await db.messageMeta.findUniqueOrThrow({ where: { messageId } }))
          .publishedAt,
        null,
      );
    const channelSchedule = await chat(a).sendMessage({
      conversationId: publicChannel,
      content: "unaffected channel schedule",
      scheduledAt: futureAt,
      clientMessageId: randomUUID(),
    });

    async function policy() {
      const rows = await db.$queryRaw<
        { state: string; frozenAt: Date | null; completedAt: Date | null }[]
      >`SELECT state,"frozenAt","completedAt" FROM native_mls_existing_policy WHERE id='private-human-v1'`;
      assert.equal(rows.length, 1);
      return rows[0]!;
    }
    const changePolicy = (tx: Pick<typeof db, "$executeRaw">, state: string) =>
      tx.$executeRaw`UPDATE native_mls_existing_policy SET state=${state} WHERE id='private-human-v1'`;
    const convert = async (id: string) => {
      const rows = await db.$queryRaw<
        { result: string }[]
      >`SELECT incommon_convert_native_existing_required(${id}) AS result`;
      assert.equal(rows.length, 1);
      return rows[0]!.result;
    };
    const marker = async (id: string) => {
      const rows = await db.$queryRaw<
        {
          conversationId: string;
          policyId: string;
          archiveClosedAt: Date;
          requiredAt: Date;
          legacyUploadDrainUntil: Date | null;
          predecessorGeneration: number | null;
          predecessorGroupId: string | null;
          predecessorRosterHash: string | null;
        }[]
      >`
        SELECT "conversationId","policyId","archiveClosedAt","requiredAt","legacyUploadDrainUntil","predecessorGeneration","predecessorGroupId","predecessorRosterHash" FROM native_mls_existing_required WHERE "conversationId"=${id}`;
      return rows[0] ?? null;
    };
    const audience = async (id: string) =>
      db.$queryRaw<
        { userId: string; entitlementAtFence: string }[]
      >`SELECT "userId","entitlementAtFence" FROM native_mls_existing_archive_audience WHERE "conversationId"=${id} ORDER BY "userId"`;
    const canceled = async (id: string) =>
      db.$queryRaw<
        {
          messageId: string;
          senderId: string;
          policyId: string;
          canceledAt: Date;
          reason: string;
        }[]
      >`SELECT "messageId","senderId","policyId","canceledAt",reason FROM native_mls_canceled_schedule WHERE "conversationId"=${id} ORDER BY "messageId"`;
    const blockedCount = async () =>
      (
        await db.$queryRawUnsafe<{ count: number }[]>(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND cardinality(pg_blocking_pids(pid))>0",
        )
      )[0]!.count;
    async function waitForBlocked(n: number) {
      const deadline = Date.now() + 4000;
      while ((await blockedCount()) < n && Date.now() < deadline)
        await wait(15);
      assert.ok(
        (await blockedCount()) >= n,
        "actual PostgreSQL freeze lock contention missing",
      );
    }
    const rawMessage = (
      tx: Pick<typeof db, "message">,
      id: string,
      sender: Device,
      content: string,
    ) =>
      tx.message.create({
        data: { conversationId: id, senderId: sender.ownerId, content },
      });
    assert.deepEqual(await policy(), {
      state: "disabled",
      frozenAt: null,
      completedAt: null,
    });
    await assert.rejects(changePolicy(db, "frozen"));
    assert.deepEqual(await policy(), {
      state: "disabled",
      frozenAt: null,
      completedAt: null,
    });
    await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`;
    const born = await chat(b, true).createDm({ userId: c.ownerId });
    conversations.push(born.conversationId);
    assert.equal(born.transport, "native-required");
    const birthMarker = await db.nativeMlsRequired.findUniqueOrThrow({
      where: { conversationId: born.conversationId },
    });
    for (const id of [
      matrix,
      historicalCutover,
      born.conversationId,
      publicChannel,
      spaceGroup,
      projectGroup,
    ])
      assert.equal(await marker(id), null);

    // Rollback of a pending freeze admits an old writer only after the actual
    // row lock is released; a rolled-back transition has no durable effects.
    let rollbackWriter: Promise<unknown> | undefined;
    const rollback = new Error("intentional fixture rollback");
    await assert.rejects(
      db.$transaction(
        async (tx) => {
          assert.equal(await changePolicy(tx, "frozen"), 1);
          rollbackWriter = rawMessage(
            db,
            otherLegacy,
            b,
            "write after rolled-back freeze",
          );
          void rollbackWriter.catch(() => undefined);
          await waitForBlocked(1);
          throw rollback;
        },
        { timeout: 8000 },
      ),
      (error) => error === rollback,
    );
    assert.ok(rollbackWriter);
    await rollbackWriter;
    assert.deepEqual(await policy(), {
      state: "disabled",
      frozenAt: null,
      completedAt: null,
    });

    // Existing upload authorization cannot be retroactively revoked. Freeze
    // preserves its exact terminal expiry; no later legacy write is admitted.
    const lease = new Date(Date.now() + 35_000);
    await db.conversation.update({
      where: { id: historical },
      data: { legacyChatUploadUntil: lease },
    });
    // A stale repeatable-read transaction saw disabled before the committed
    // transition. Its later old writer must not use that stale snapshot.
    let staleReadyResolve!: () => void, staleRelease!: () => void;
    const staleReady = new Promise<void>((resolve) => {
      staleReadyResolve = resolve;
    });
    const staleBarrier = new Promise<void>((resolve) => {
      staleRelease = resolve;
    });
    const stale = db.$transaction(
      async (tx) => {
        const state = await tx.$queryRaw<
          { state: string }[]
        >`SELECT state FROM native_mls_existing_policy WHERE id='private-human-v1'`;
        assert.equal(state[0]!.state, "disabled");
        staleReadyResolve();
        await staleBarrier;
        await rawMessage(tx, historicalDm, a, "stale transaction downgrade");
      },
      { isolationLevel: "RepeatableRead", timeout: 8000 },
    );
    void stale.catch(() => undefined);
    await Promise.race([
      staleReady,
      stale.then(() => assert.fail("stale transaction completed too soon")),
    ]);
    let freezing: Promise<unknown> | undefined,
      late: Promise<unknown> | undefined,
      lastLegacyId = "";
    let freezeLockedResolve!: () => void, freezeCommitResolve!: () => void;
    const freezeLocked = new Promise<void>((resolve) => {
      freezeLockedResolve = resolve;
    });
    const freezeCommit = new Promise<void>((resolve) => {
      freezeCommitResolve = resolve;
    });
    try {
      // An admitted writer holds the shared policy lock. Demonstrate that
      // activation waits for it, then hold the actual exclusive UPDATE before
      // COMMIT to test a different parent writer against the post-freeze lock.
      // PostgreSQL does not promise strict FIFO admission of compatible
      // shared holders while a writer is merely queued for an exclusive lock.
      await db.$transaction(
        async (tx) => {
          const last = await rawMessage(
            tx,
            historical,
            a,
            "last serialized plaintext before global freeze",
          );
          lastLegacyId = last.id;
          await tx.messageMeta.create({
            data: {
              messageId: last.id,
              conversationId: historical,
              senderId: a.ownerId,
              publishedAt: new Date(),
            },
          });
          freezing = db.$transaction(
            async (freezeTx) => {
              const count = await changePolicy(freezeTx, "frozen");
              freezeLockedResolve();
              await freezeCommit;
              return count;
            },
            { timeout: 8000 },
          );
          void freezing.catch(() => undefined);
          await waitForBlocked(1);
        },
        { timeout: 8000 },
      );
      assert.ok(freezing);
      await Promise.race([
        freezeLocked,
        freezing.then(() =>
          assert.fail("freeze committed before releasing its test barrier"),
        ),
      ]);
      late = rawMessage(db, otherLegacy, b, "late writer after global freeze");
      void late.catch(() => undefined);
      await waitForBlocked(1);
      freezeCommitResolve();
      assert.equal(await freezing, 1);
    } finally {
      freezeCommitResolve();
      staleRelease();
    }
    assert.ok(late);
    await assert.rejects(late);
    await assert.rejects(stale);
    const frozen = await policy();
    assert.equal(frozen.state, "frozen");
    assert.ok(frozen.frozenAt instanceof Date);
    assert.equal(frozen.completedAt, null);
    assert.ok(lastLegacyId);
    assert.ok(await db.message.findUnique({ where: { id: lastLegacyId } }));
    assert.equal(
      await db.message.count({
        where: {
          content: {
            in: [
              "late writer after global freeze",
              "stale transaction downgrade",
            ],
          },
        },
      }),
      0,
    );
    // Completion cannot be claimed while eligible open conversations remain.
    await assert.rejects(changePolicy(db, "complete"));
    for (const attempt of [
      () => changePolicy(db, "disabled"),
      () =>
        db.$executeRaw`UPDATE native_mls_existing_policy SET "frozenAt"=NULL WHERE id='private-human-v1'`,
      () =>
        db.$executeRaw`DELETE FROM native_mls_existing_policy WHERE id='private-human-v1'`,
      () =>
        db.$executeRaw`INSERT INTO native_mls_existing_policy (id,state) VALUES ('other','disabled')`,
    ])
      await assert.rejects(attempt());
    assert.deepEqual(await policy(), frozen);
    await assert.rejects(
      db.conversation.update({
        where: { id: publicChannel },
        data: { type: "group", isPublic: false },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: spaceGroup },
        data: { spaceId: null },
      }),
    );
    await assert.rejects(
      db.project.update({
        where: { id: project.id },
        data: { conversationId: null },
      }),
    );
    await assert.rejects(
      db.project.update({
        where: { id: project.id },
        data: { conversationId: historical },
      }),
    );

    // Global freeze protects the gap before bounded per-thread conversion.
    for (const id of [
      historical,
      historicalDm,
      otherLegacy,
      evicteeGroup,
      pendingDm,
      oversized,
    ])
      assert.equal(await marker(id), null);
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: historical } }))
        .plaintextWritesClosed,
      false,
    );
    const pendingView = await chat(a).getConversation({
      conversationId: historical,
    });
    assert.equal(pendingView.transport, "native-policy-required");
    assert.equal(pendingView.plaintextWritesClosed, true);
    assert.equal(pendingView.nativePolicyConverted, false);
    assert.equal(pendingView.legacyArchiveVisible, false);
    assert.deepEqual(await chat(a).messages({ conversationId: historical }), {
      items: [],
      nextCursor: null,
    });
    assert.deepEqual(
      await chat(a).heldLegacySchedules({ conversationId: historical }),
      { items: [], nextCursor: null },
    );
    await assert.rejects(
      chat(a).forwardMessage({
        messageId: initial.id,
        conversationId: publicChannel,
      }),
    );
    await assert.rejects(
      db.message.create({
        data: {
          conversationId: publicChannel,
          senderId: a.ownerId,
          content: "raw forward of frozen content",
          forwardedFromId: initial.id,
        },
      }),
    );
    await assert.rejects(
      chat(a).sendMessage({
        conversationId: historical,
        content: "new legacy API downgrade",
      }),
    );
    await assert.rejects(
      chat(a).editMessage({
        messageId: initial.id,
        content: "new plaintext edit",
      }),
    );
    await assert.rejects(rawMessage(db, historical, a, "new raw writer"));
    await assert.rejects(
      db.message.update({
        where: { id: initial.id },
        data: { content: "raw old edit" },
      }),
    );
    await assert.rejects(
      db.messageMeta.create({
        data: {
          messageId: randomUUID(),
          conversationId: historical,
          senderId: a.ownerId,
          mediaKey: "synthetic",
        },
      }),
    );
    await assert.rejects(
      db.messageReaction.create({
        data: { messageId: initial.id, userId: b.ownerId, emoji: "👍" },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { legacyChatUploadUntil: new Date(lease.getTime() + 60_000) },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { legacyChatUploadUntil: null },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { type: "channel", isPublic: true },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { id: randomUUID() },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { announcement: "raw post-freeze announcement" },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: historical },
        data: { disappearingSeconds: 60 },
      }),
    );
    await assert.rejects(
      db.conversationParticipant.create({
        data: {
          conversationId: historical,
          userId: e.ownerId,
          status: "active",
          role: "member",
        },
      }),
    );
    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, e.ownerId, pendingInvite.id, "accept"),
      ),
      { conversationId: null },
    );
    assert.equal(
      (
        await db.conversationJoinRequest.findUniqueOrThrow({
          where: { id: pendingInvite.id },
        })
      ).status,
      "pending",
    );
    assert.equal(
      await db.conversationParticipant.findUnique({
        where: {
          conversationId_userId: {
            conversationId: otherLegacy,
            userId: e.ownerId,
          },
        },
      }),
      null,
    );

    await assert.rejects(
      chat(d).respondRequest({ conversationId: pendingDm, accept: true }),
    );
    // A legitimate removal can narrow the frozen archive audience, but cannot
    // create rights for a member who rejoins after the conversion boundary.
    await db.conversationParticipant.update({
      where: {
        conversationId_userId: {
          conversationId: evicteeGroup,
          userId: c.ownerId,
        },
      },
      data: { status: "left", leftAt: new Date() },
    });
    const pendingChallenge = await api(
      a,
      "challenge",
      input(a, "status", {}, historical),
    );
    assert.equal(pendingChallenge.statusCode, 409, pendingChallenge.body);
    assert.equal(pendingChallenge.json().error, "native_policy_pending");
    const pendingOldProof = await api(a, "execute", oldProof);
    assert.equal(pendingOldProof.statusCode, 409, pendingOldProof.body);
    assert.equal(pendingOldProof.json().error, "native_policy_pending");
    assert.ok(
      await db.nativeMlsV3Challenge.findUnique({
        where: { id: oldProof.challengeId },
      }),
    );
    await assert.rejects(directOldEnvelope());
    assert.equal(
      await db.nativeMlsV3Envelope.count({
        where: {
          conversationId: historical,
          generation: oldNative.scope.generation,
        },
      }),
      2,
    );

    assert.equal(
      (await api(e, "challenge", input(e, "status", {}, historical)))
        .statusCode,
      404,
    );
    for (const version of [1, 2] as const)
      assert.equal(
        (
          await api(a, "challenge", input(a, "status", {}, historical), {
            version,
          })
        ).statusCode,
        404,
      );
    // The real late scheduler must not publish the due private message, while
    // matching unrelated channel work is still independently processed.
    await db.message.update({
      where: { id: channelSchedule.id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
    assert.equal(await publishDueMessages(db, new Date(), () => undefined), 1);
    assert.ok(
      (
        await db.messageMeta.findUniqueOrThrow({
          where: { messageId: channelSchedule.id },
        })
      ).publishedAt,
    );
    for (const id of [future.id, due.id])
      assert.equal(
        (await db.messageMeta.findUniqueOrThrow({ where: { messageId: id } }))
          .publishedAt,
        null,
      );
    await assert.rejects(
      db.messageMeta.update({
        where: { messageId: due.id },
        data: { publishedAt: new Date() },
      }),
    );
    await assert.rejects(db.message.delete({ where: { id: due.id } }));
    await assert.rejects(
      db.messageMeta.delete({ where: { messageId: due.id } }),
    );
    await assert.rejects(db.message.delete({ where: { id: future.id } }));
    await cleanupExpired(db, new Date(Date.now() + 7200_000), () => undefined);
    assert.ok(await db.message.findUnique({ where: { id: due.id } }));
    assert.ok(await db.message.findUnique({ where: { id: future.id } }));
    assert.equal(
      await db.job.count({
        where: {
          dedupeKey: {
            in: [`push-message:${future.id}`, `push-message:${due.id}`],
          },
        },
      }),
      0,
    );

    // Bounded converter is atomic and idempotent, not a forged historical
    // consent: exact archive boundary and audience, no fake activation rows.
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "conversation" WHERE id=${historical} FOR UPDATE`;
        assert.equal(await convert(historical), "blocked");
        assert.equal(await marker(historical), null);
      },
      { timeout: 8000 },
    );
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "user" WHERE id=${a.ownerId} FOR UPDATE`;
        assert.equal(await convert(historical), "blocked");
        assert.equal(await marker(historical), null);
      },
      { timeout: 8000 },
    );
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "message" WHERE id=${due.id} FOR UPDATE`;
        assert.equal(await convert(historical), "blocked");
        assert.equal(await marker(historical), null);
        assert.deepEqual(await canceled(historical), []);
      },
      { timeout: 8000 },
    );
    // Even the database writer cannot forge a closure by inserting a marker
    // without the exact immutable audience and physical fence. A converter
    // transaction cannot widen the captured archive before it commits.
    await assert.rejects(
      db.$executeRaw`INSERT INTO native_mls_existing_required ("conversationId","policyId","archiveClosedAt","creationWitness") VALUES (${historicalDm},'private-human-v1',${frozen.frozenAt},pg_current_xact_id()::text)`,
    );
    assert.equal(await marker(historicalDm), null);
    await assert.rejects(
      db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { result: string }[]
        >`SELECT incommon_convert_native_existing_required(${historicalDm}) AS result`;
        assert.equal(rows[0]!.result, "converted");
        await tx.$executeRaw`INSERT INTO native_mls_existing_archive_audience ("conversationId","userId","entitlementAtFence") VALUES (${historicalDm},${e.ownerId},'active')`;
      }),
    );
    assert.equal(await marker(historicalDm), null);
    assert.deepEqual(await audience(historicalDm), []);
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: historicalDm } }))
        .plaintextWritesClosed,
      false,
    );
    // A real marker created inside the transaction is NOT yet an
    // invitation to broaden the old archive audience. This group has room
    // for a third owner under the MLS cap; only the initializing marker
    // witness guard prevents the race, not a capacity rejection.
    await assert.rejects(
      db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { result: string }[]
        >`SELECT incommon_convert_native_existing_required(${historical}) AS result`;
        assert.equal(rows[0]!.result, "converted");
        await tx.$executeRaw`INSERT INTO "conversation_participant" ("conversationId","userId",role,status) VALUES (${historical},${e.ownerId},'member','active')`;
      }),
      (error: unknown) =>
        error instanceof Error && error.message.includes("NATIVE_EXISTING_MEMBERSHIP_PENDING"),
    );
    assert.equal(await marker(historical), null);
    assert.deepEqual(await audience(historical), []);
    assert.deepEqual(await canceled(historical), []);
    assert.equal((await db.conversation.findUniqueOrThrow({ where: { id: historical } })).plaintextWritesClosed, false);
    assert.equal(await db.conversationParticipant.count({ where: { conversationId: historical, userId: e.ownerId } }), 0);
    const conversions = await Promise.all([
      convert(historical),
      convert(historical),
    ]);
    assert.equal(
      conversions.filter((result) => result === "converted").length,
      1,
    );
    assert.ok(
      conversions.some((result) => ["already", "blocked"].includes(result)),
    );
    assert.equal(await convert(historical), "already");
    const fixed = await marker(historical);
    assert.ok(fixed);
    assert.equal(fixed.policyId, "private-human-v1");
    assert.deepEqual(fixed.archiveClosedAt, frozen.frozenAt);
    assert.deepEqual(fixed.legacyUploadDrainUntil, lease);
    assert.deepEqual(
      {
        generation: fixed.predecessorGeneration,
        groupId: fixed.predecessorGroupId,
        rosterHash: fixed.predecessorRosterHash,
      },
      oldNative.scope,
    );
    assert.deepEqual(
      (await audience(historical)).map((row) => row.userId),
      [a.ownerId, b.ownerId].sort(),
    );
    assert.ok(
      (await audience(historical)).every(
        (row) => row.entitlementAtFence === "active",
      ),
    );
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: historical } }))
        .plaintextWritesClosed,
      true,
    );
    assert.equal(
      await db.nativeMlsCutover.count({
        where: { conversationId: historical },
      }),
      0,
    );
    assert.equal(
      await db.nativeMlsCutoverApproval.count({
        where: { conversationId: historical },
      }),
      0,
    );
    assert.equal(
      await db.nativeMlsCutoverReceipt.count({
        where: { conversationId: historical },
      }),
      0,
    );
    assert.equal(
      await db.nativeMlsRequired.count({
        where: { conversationId: historical },
      }),
      0,
    );
    const tombstones = await canceled(historical);
    assert.deepEqual(
      tombstones.map((row) => row.messageId).sort(),
      [future.id, due.id].sort(),
    );
    assert.equal(
      tombstones.find((row) => row.messageId === future.id)?.senderId,
      a.ownerId,
    );
    assert.equal(
      tombstones.find((row) => row.messageId === due.id)?.senderId,
      b.ownerId,
    );
    assert.ok(
      tombstones.every(
        (row) =>
          row.policyId === "private-human-v1" &&
          row.canceledAt instanceof Date &&
          row.reason === "mandatory-encryption",
      ),
    );
    const closedSummary = await chat(a).getConversation({
      conversationId: historical,
    });
    assert.equal(closedSummary.transport, "native-policy-required");
    assert.equal(closedSummary.nativePolicyConverted, true);
    assert.equal(closedSummary.legacyArchiveVisible, true);
    const archived = await chat(b).messages({ conversationId: historical });
    const archiveIds = archived.items.map((row) => row.id);
    assert.ok(archiveIds.includes(initial.id));
    assert.ok(archiveIds.includes(published.id));
    assert.ok(archiveIds.includes(lastLegacyId));
    assert.ok(!archiveIds.includes(future.id));
    assert.ok(!archiveIds.includes(due.id));
    const heldA = await chat(a).heldLegacySchedules({
      conversationId: historical,
    });
    const heldB = await chat(b).heldLegacySchedules({
      conversationId: historical,
    });
    assert.deepEqual(
      heldA.items.map((row) => ({
        id: row.id,
        senderId: row.senderId,
        content: row.content,
      })),
      [{ id: future.id, senderId: a.ownerId, content: future.content }],
    );
    assert.deepEqual(
      heldB.items.map((row) => ({
        id: row.id,
        senderId: row.senderId,
        content: row.content,
      })),
      [{ id: due.id, senderId: b.ownerId, content: due.content }],
    );
    for (const entry of [...heldA.items, ...heldB.items])
      assert.deepEqual(
        Object.keys(entry).sort(),
        [
          "id",
          "senderId",
          "content",
          "createdAt",
          "scheduledAt",
          "mediaType",
          "mediaName",
        ].sort(),
      );
    assert.equal(heldA.items[0]?.mediaName, "fixture-draft.png");
    assert.equal(heldA.items[0]?.mediaType, "image");
    assert.equal(heldA.nextCursor, null);
    assert.equal(heldB.nextCursor, null);
    const senderArchive = await chat(a).messages({
      conversationId: historical,
    });
    assert.ok(
      !senderArchive.items.some((row) => [future.id, due.id].includes(row.id)),
    );
    assert.ok(
      (await chat(b).listFavorites()).items.some(
        (row) => row.id === initial.id,
      ),
    );
    assert.deepEqual(await sync(b).syncState({ conversationId: historical }), {
      items: [],
    });
    const afterWorker = await publishDueMessages(
      db,
      new Date(Date.now() + 7200_000),
      () => undefined,
    );
    assert.equal(afterWorker, 0);
    for (const attempt of [
      () =>
        db.$executeRaw`DELETE FROM native_mls_existing_required WHERE "conversationId"=${historical}`,
      () =>
        db.$executeRaw`UPDATE native_mls_existing_required SET "archiveClosedAt"=(clock_timestamp() AT TIME ZONE 'UTC') WHERE "conversationId"=${historical}`,
      () =>
        db.$executeRaw`INSERT INTO native_mls_existing_archive_audience ("conversationId","userId","entitlementAtFence") VALUES (${historical},${e.ownerId},'active')`,
      () =>
        db.$executeRaw`UPDATE native_mls_existing_archive_audience SET "entitlementAtFence"='dm-request' WHERE "conversationId"=${historical} AND "userId"=${a.ownerId}`,
      () =>
        db.$executeRaw`DELETE FROM native_mls_existing_archive_audience WHERE "conversationId"=${historical} AND "userId"=${a.ownerId}`,
      () =>
        db.$executeRaw`UPDATE native_mls_canceled_schedule SET "senderId"=${e.ownerId} WHERE "messageId"=${future.id}`,
      () =>
        db.$executeRaw`DELETE FROM native_mls_canceled_schedule WHERE "messageId"=${future.id}`,
      () =>
        db.conversation.update({
          where: { id: historical },
          data: { plaintextWritesClosed: false },
        }),
      () =>
        db.secureConversation.create({ data: { conversationId: historical } }),
    ])
      await assert.rejects(attempt());
    assert.deepEqual(await marker(historical), fixed);
    assert.deepEqual(await canceled(historical), tombstones);
    const legacyPolicy = {
      policyId: fixed.policyId,
      archiveClosedAt: fixed.archiveClosedAt.toISOString(),
    };
    const current = await call(a, "status", {}, 200, historical);
    assert.equal(current.nativeRequiredLegacy, true);
    assert.equal(current.plaintextWritesClosed, true);
    assert.equal(current.cutoverAvailable, false);
    assert.equal(current.nativeCutover, null);
    assert.deepEqual(current.restartFrom, oldNative.scope);
    assert.deepEqual(
      current.nativeRequiredLegacyArchive.predecessor,
      oldNative.scope,
    );
    assert.equal(
      current.nativeRequiredLegacyArchive.archiveClosedAt,
      legacyPolicy.archiveClosedAt,
    );
    assert.deepEqual(current.activationApprovals, []);
    assert.equal(current.state, "invalidated");
    await call(
      a,
      "read",
      { ...oldNative.scope, after: 0 },
      [404, 409],
      historical,
    );
    await assert.rejects(directOldEnvelope());
    assert.ok(
      [404, 409].includes((await api(a, "execute", oldProof)).statusCode),
    );
    assert.equal(
      await db.nativeMlsV3Envelope.count({
        where: {
          conversationId: historical,
          generation: oldNative.scope.generation,
        },
      }),
      2,
    );

    const invalidRequest = {
      selectedDeviceIds: [a.deviceId, b.deviceId].sort(),
      receipt: randomUUID(),
      previous: oldNative.scope,
    };
    await call(a, "request", invalidRequest, [400, 409], historical);
    await call(
      a,
      "request",
      {
        ...invalidRequest,
        nativeRequiredLegacyPolicy: {
          ...legacyPolicy,
          archiveClosedAt: new Date(0).toISOString(),
        },
      },
      [400, 409],
      historical,
    );
    await call(
      a,
      "request",
      {
        ...invalidRequest,
        receipt: oldNative.status.transitionReceipt,
        nativeRequiredLegacyPolicy: legacyPolicy,
      },
      409,
      historical,
    );
    const fresh = await activateGroup(
      [a, b],
      oldNative.scope,
      historical,
      legacyPolicy,
    );
    assert.equal(fresh.status.nativeRequiredLegacy, true);
    assert.equal(fresh.status.state, "active");
    assert.deepEqual(fresh.status.activationApprovals, []);
    const newPacket = {
      ...fresh.scope,
      receipt: randomUUID(),
      bytes: opaque(),
    };
    assert.deepEqual(await call(a, "send", newPacket, 200, historical), {
      seq: 2,
    });
    const freshRead = await call(
      b,
      "read",
      { ...fresh.scope, after: 0 },
      200,
      historical,
    );
    assert.equal(freshRead.events.length, 2);
    assert.equal(freshRead.events[0].welcome, fresh.commit.welcome);
    assert.notEqual(freshRead.events[0].welcome, oldNative.commit.welcome);
    assert.equal(freshRead.events[1].bytes, newPacket.bytes);
    await call(
      a,
      "send",
      {
        ...fresh.scope,
        receipt: oldEncrypted.receipt,
        bytes: oldEncrypted.bytes,
      },
      409,
      historical,
    );
    await call(
      a,
      "approveCutover",
      activation(fresh.scope, fresh.groupStateTag),
      [403, 409],
      historical,
    );
    // A delayed file capability is checked against the exact recorded legacy
    // lease, independently from text readiness. Wait for actual wall clock.
    const mediaAuthority = () =>
      db.$transaction(async (tx) => {
        const scope = await lockNativeMlsV3Scope(
          tx,
          { userId: a.ownerId, sessionId: sessions.get(a.ownerId)! },
          a.deviceId,
          historical,
          origin,
        );
        return requireCurrentNativeMlsV3Media(tx, scope, {
          ...fresh.scope,
          epoch: 1,
        });
      });
    assert.ok(
      Date.now() < lease.getTime(),
      "fixture must exercise the live legacy-upload drain boundary",
    );
    assert.equal(
      (await call(a, "status", {}, 200, historical)).legacyUploadDrainPending,
      true,
    );
    await assert.rejects(mediaAuthority());
    const drainWait = lease.getTime() - Date.now();
    if (drainWait > 0) await wait(drainWait + 100);
    const mediaAllowed = await mediaAuthority();
    assert.equal(mediaAllowed.conversationId, historical);
    assert.equal(
      (await call(a, "status", {}, 200, historical)).legacyUploadDrainPending,
      false,
    );

    // A new group participant sees no old archive or previous MLS envelopes.
    await db.$transaction((tx) =>
      queueGroupInvitations(tx, historical, a.ownerId, [e.ownerId]),
    );
    const newlyInvited = await db.conversationJoinRequest.findUniqueOrThrow({
      where: {
        conversationId_recipientId: {
          conversationId: historical,
          recipientId: e.ownerId,
        },
      },
    });
    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, e.ownerId, newlyInvited.id, "accept"),
      ),
      { conversationId: historical },
    );
    const newcomer = await chat(e).getConversation({
      conversationId: historical,
    });
    assert.equal(newcomer.transport, "native-policy-required");
    assert.equal(newcomer.legacyArchiveVisible, false);
    assert.equal(newcomer.lastMessage, null);
    assert.equal(newcomer.unreadCount, 0);
    assert.deepEqual(await chat(e).messages({ conversationId: historical }), {
      items: [],
      nextCursor: null,
    });
    assert.deepEqual(
      (
        await chat(e).searchMessages({
          conversationId: historical,
          query: "historical plaintext",
        })
      ).items,
      [],
    );
    assert.deepEqual(
      (await chat(e).gallery({ conversationId: historical, kind: "links" }))
        .items,
      [],
    );
    await assert.rejects(chat(e).favoriteMessage({ messageId: initial.id }));
    assert.deepEqual(
      await chat(e).heldLegacySchedules({ conversationId: historical }),
      { items: [], nextCursor: null },
    );
    await call(e, "read", { ...fresh.scope, after: 0 }, [404, 409], historical);
    const successor = await activateGroup(
      [a, b, e],
      fresh.scope,
      historical,
      legacyPolicy,
    );
    const successorEvents = (
      await call(e, "read", { ...successor.scope, after: 0 }, 200, historical)
    ).events;
    assert.equal(successorEvents.length, 1);
    assert.equal(successorEvents[0].welcome, successor.commit.welcome);
    assert.notEqual(successorEvents[0].welcome, fresh.commit.welcome);
    assert.deepEqual(await marker(historical), fixed);
    assert.deepEqual(
      (await audience(historical)).map((row) => row.userId),
      [a.ownerId, b.ownerId].sort(),
    );
    // Mapping to an original audience never overrides live privacy and
    // account state. Held schedules use precisely the same sender ACL.
    await db.blockedUser.create({
      data: { blockerId: b.ownerId, blockedId: a.ownerId },
    });
    for (const member of [a, b]) {
      assert.equal(
        (await chat(member).getConversation({ conversationId: historical }))
          .legacyArchiveVisible,
        false,
      );
      assert.deepEqual(
        await chat(member).messages({ conversationId: historical }),
        { items: [], nextCursor: null },
      );
      assert.deepEqual(
        await chat(member).heldLegacySchedules({ conversationId: historical }),
        { items: [], nextCursor: null },
      );
      assert.deepEqual(
        (
          await chat(member).searchMessages({
            conversationId: historical,
            query: "historical plaintext",
          })
        ).items,
        [],
      );
      assert.ok(
        !(await chat(member).listFavorites()).items.some(
          (row) => row.id === initial.id,
        ),
      );
    }
    await db.blockedUser.deleteMany({
      where: { blockerId: b.ownerId, blockedId: a.ownerId },
    });
    assert.equal(
      (await chat(b).getConversation({ conversationId: historical }))
        .legacyArchiveVisible,
      true,
    );
    await db.accountState.create({
      data: { userId: b.ownerId, deactivatedAt: new Date() },
    });
    assert.equal(
      (await chat(b).getConversation({ conversationId: historical }))
        .legacyArchiveVisible,
      false,
    );
    assert.deepEqual(
      await chat(b).heldLegacySchedules({ conversationId: historical }),
      { items: [], nextCursor: null },
    );
    await db.accountState.update({
      where: { userId: b.ownerId },
      data: { deactivatedAt: null },
    });
    assert.equal(
      (await chat(b).getConversation({ conversationId: historical }))
        .legacyArchiveVisible,
      true,
    );
    assert.equal(
      (await call(a, "status", {}, 200, historical)).state,
      "invalidated",
    );

    // All remaining eligible historical threads converge without touching
    // Matrix, historical approved cutover, required-at-birth, or excluded scopes.
    for (const id of [historicalDm, otherLegacy, evicteeGroup, pendingDm])
      assert.equal(await convert(id), "converted");
    assert.ok(
      (await chat(c).messages({ conversationId: historicalDm })).items.some(
        (row) => row.id === dmMessage.id,
      ),
    );
    assert.ok(
      (await chat(d).messages({ conversationId: otherLegacy })).items.some(
        (row) => row.id === otherMessage.id,
      ),
    );
    assert.deepEqual(
      (await audience(evicteeGroup)).map((row) => row.userId),
      [a.ownerId, b.ownerId].sort(),
    );
    await db.conversationParticipant.update({
      where: {
        conversationId_userId: {
          conversationId: evicteeGroup,
          userId: c.ownerId,
        },
      },
      data: { status: "active", leftAt: null, joinedAt: new Date() },
    });
    assert.equal(
      (await chat(c).getConversation({ conversationId: evicteeGroup }))
        .legacyArchiveVisible,
      false,
    );
    assert.ok(
      !(await chat(c).messages({ conversationId: evicteeGroup })).items.some(
        (row) => row.id === evicteeMessage.id,
      ),
    );
    assert.equal(
      (await audience(pendingDm)).find((row) => row.userId === d.ownerId)
        ?.entitlementAtFence,
      "dm-request",
    );
    assert.equal(
      (await chat(d).getConversation({ conversationId: pendingDm }))
        .legacyArchiveVisible,
      false,
    );
    assert.deepEqual(await chat(d).messages({ conversationId: pendingDm }), {
      items: [],
      nextCursor: null,
    });
    assert.deepEqual(
      await chat(d).respondRequest({ conversationId: pendingDm, accept: true }),
      { accepted: true },
    );
    assert.ok(
      (await chat(d).messages({ conversationId: pendingDm })).items.some(
        (row) => row.id === pendingDmMessage.id,
      ),
    );
    const pendingDmMarker = await marker(pendingDm);
    assert.ok(pendingDmMarker);
    const acceptedDm = await activateGroup([a, d], null, pendingDm, {
      policyId: pendingDmMarker.policyId,
      archiveClosedAt: pendingDmMarker.archiveClosedAt.toISOString(),
    });
    assert.equal(acceptedDm.status.state, "active");
    assert.equal(acceptedDm.status.nativeRequiredLegacy, true);

    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, e.ownerId, pendingInvite.id, "accept"),
      ),
      { conversationId: otherLegacy },
    );
    assert.deepEqual(await chat(e).messages({ conversationId: otherLegacy }), {
      items: [],
      nextCursor: null,
    });
    assert.equal(await convert(oversized), "converted");
    assert.equal((await audience(oversized)).length, 5);
    assert.ok(
      (await chat(e).messages({ conversationId: oversized })).items.some(
        (row) => row.id === oversizedMessage.id,
      ),
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, oversized))).statusCode,
      404,
    );
    await db.conversationParticipant.update({
      where: {
        conversationId_userId: { conversationId: oversized, userId: e.ownerId },
      },
      data: { status: "left", leftAt: new Date() },
    });
    await assert.rejects(chat(e).messages({ conversationId: oversized }));
    const overFixed = await marker(oversized);
    assert.ok(overFixed);
    const reduced = await activateGroup([a, b, c, d], null, oversized, {
      policyId: overFixed.policyId,
      archiveClosedAt: overFixed.archiveClosedAt.toISOString(),
    });
    assert.equal(reduced.status.state, "active");
    assert.equal((await audience(oversized)).length, 5);
    for (const id of [
      matrix,
      historicalCutover,
      born.conversationId,
      publicChannel,
      spaceGroup,
      projectGroup,
    ]) {
      assert.equal(await convert(id), "skipped");
      assert.equal(await marker(id), null);
    }
    assert.deepEqual(
      await db.nativeMlsCutover.findUniqueOrThrow({
        where: { conversationId: historicalCutover },
      }),
      approvedMarker,
    );
    assert.deepEqual(
      await db.nativeMlsRequired.findUniqueOrThrow({
        where: { conversationId: born.conversationId },
      }),
      birthMarker,
    );
    for (const id of [publicChannel, spaceGroup, projectGroup])
      assert.equal(
        (await chat(a).getConversation({ conversationId: id })).transport,
        "legacy",
      );
    assert.equal(
      (await chat(b).getConversation({ conversationId: matrix })).transport,
      "matrix",
    );
    assert.equal(
      (await chat(a).getConversation({ conversationId: historicalCutover }))
        .transport,
      "native",
    );
    assert.equal(
      (await chat(b).getConversation({ conversationId: born.conversationId }))
        .transport,
      "native-required",
    );
    assert.equal(await changePolicy(db, "complete"), 1);
    const complete = await policy();
    assert.equal(complete.state, "complete");
    assert.deepEqual(complete.frozenAt, frozen.frozenAt);
    assert.ok(complete.completedAt instanceof Date);
    await assert.rejects(changePolicy(db, "frozen"));
    await assert.rejects(changePolicy(db, "disabled"));
    assert.deepEqual(await policy(), complete);
    await assert.rejects(
      rawMessage(db, historical, a, "post-completion old writer"),
    );
  },
);
