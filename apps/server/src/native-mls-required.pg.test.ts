import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "@blabber/api/routers/chat";
import { socialRouter } from "@blabber/api/routers/social";
import { uniqueRouter } from "@blabber/api/routers/unique";
import { etap1Router } from "@blabber/api/routers/etap1";
import { initRealtimeRedis } from "@blabber/api/lib/realtime";
import { respondToGroupInvitation } from "@blabber/api/lib/group-invitations";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

// Native creation policy is an actual database and tRPC integration test.
// Opaque control-plane MLS records here are not cryptographic browser acceptance.
const run = process.env.RUN_NATIVE_MLS_REQUIRED_PG === "1";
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
  "native-required creation fences all new supported private threads without affecting historical or unsupported transports",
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
    const stories: string[] = [];
    const matrixEnv = process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = "false";
    t.after(async () => {
      if (matrixEnv === undefined)
        delete process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
      else process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = matrixEnv;
      await Promise.all(
        [...apps.values(), ...offApps.values()].map((app) => app.close()),
      );
      await db.messageMeta.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.participantSync.deleteMany({
        where: { conversationId: { in: conversations } },
      });
      await db.storyInteraction.deleteMany({
        where: { storyId: { in: stories } },
      });
      await db.$transaction(async (tx) => {
        await tx.project.deleteMany({ where: { id: { in: projects } } });
        await tx.conversation.deleteMany({
          where: { createdById: { in: ownerIds } },
        });
      });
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
    const social = (u: Device, required = false) =>
      socialRouter.createCaller(ctx(u, required) as never);
    const unique = (u: Device, required = false) =>
      uniqueRouter.createCaller(ctx(u, required) as never);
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

    async function createExisting(left: Device, right: Device, closed = false) {
      const id = randomUUID();
      conversations.push(id);
      return db.conversation.create({
        data: {
          id,
          type: "dm",
          createdById: left.ownerId,
          plaintextWritesClosed: closed,
          ...(closed ? { secureConversation: { create: {} } } : {}),
          participants: {
            create: [
              { userId: left.ownerId, role: "owner", status: "active" },
              { userId: right.ownerId, role: "member", status: "active" },
            ],
          },
        },
      });
    }
    const baseline = await createExisting(a, b);
    const historical = await chat(a).sendMessage({
      conversationId: baseline.id,
      content: "historical plaintext before policy",
      clientMessageId: randomUUID(),
    });
    assert.equal(historical.content, "historical plaintext before policy");
    const matrix = await createExisting(b, c, true);
    assert.equal(
      (await chat(b).getConversation({ conversationId: matrix.id })).transport,
      "matrix",
    );
    assert.equal(
      (await chat(a).getConversation({ conversationId: baseline.id }))
        .transport,
      "legacy",
    );
    async function policy() {
      const rows = await db.$queryRaw<
        { enabled: boolean; enabledAt: Date | null }[]
      >`SELECT enabled,"enabledAt" FROM native_mls_creation_policy WHERE id='private-human'`;
      assert.equal(rows.length, 1);
      return rows[0]!;
    }
    const setPolicy = (tx: Pick<typeof db, "$executeRaw">) =>
      tx.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`;
    assert.deepEqual(await policy(), { enabled: false, enabledAt: null });
    const rawCreate = (
      tx: Pick<typeof db, "$executeRaw">,
      id: string,
      closed = false,
      kind = "group",
    ) => tx.$executeRaw`
      INSERT INTO "conversation" (id,type,"createdById","updatedAt","plaintextWritesClosed")
      VALUES (${id},${kind},${a.ownerId},(clock_timestamp() AT TIME ZONE 'UTC'),${closed})`;
    async function assertAbsent(id: string) {
      assert.equal(await db.conversation.findUnique({ where: { id } }), null);
      assert.equal(
        await db.message.count({ where: { conversationId: id } }),
        0,
      );
      assert.equal(
        await db.messageMeta.count({ where: { conversationId: id } }),
        0,
      );
    }
    async function assertRequired(id: string, member: Device) {
      const row = await db.conversation.findUniqueOrThrow({ where: { id } });
      assert.equal(row.plaintextWritesClosed, true);
      const marker = await db.$queryRaw<
        { requiredAt: Date }[]
      >`SELECT "requiredAt" FROM native_mls_required WHERE "conversationId"=${id}`;
      assert.equal(marker.length, 1);
      assert.ok(marker[0]!.requiredAt instanceof Date);
      assert.equal(
        await db.secureConversation.count({ where: { conversationId: id } }),
        0,
      );
      assert.equal(
        await db.nativeMlsCutover.count({ where: { conversationId: id } }),
        0,
      );
      const summary = await chat(member).getConversation({
        conversationId: id,
      });
      assert.equal(summary.transport, "native-required");
      assert.equal(summary.plaintextWritesClosed, true);
      assert.equal(summary.legacyArchiveVisible, false);
      assert.deepEqual(await chat(member).messages({ conversationId: id }), {
        items: [],
        nextCursor: null,
      });
      if (summary.myStatus === "active") {
        assert.deepEqual(await sync(member).syncState({ conversationId: id }), {
          items: [],
        });
      } else {
        await assert.rejects(sync(member).syncState({ conversationId: id }));
      }
      return marker[0]!;
    }
    async function assertNoLegacyWrite(id: string, member: Device) {
      await assert.rejects(
        chat(member).sendMessage({
          conversationId: id,
          content: "forbidden new plaintext",
          clientMessageId: randomUUID(),
        }),
      );
      await assert.rejects(
        chat(member, true).sendMessage({
          conversationId: id,
          content: "forbidden scheduled plaintext",
          scheduledAt: new Date(Date.now() + 60_000),
          clientMessageId: randomUUID(),
        }),
      );
      await assert.rejects(
        db.$executeRaw`INSERT INTO "message" (id,"conversationId","senderId",content) VALUES (${randomUUID()},${id},${member.ownerId},'old raw writer')`,
      );
      await assert.rejects(
        db.messageMeta.create({
          data: {
            messageId: randomUUID(),
            conversationId: id,
            senderId: member.ownerId,
            mediaKey: "synthetic",
          },
        }),
      );
      await assert.rejects(
        db.conversation.update({
          where: { id },
          data: { legacyChatUploadUntil: new Date(Date.now() + 60_000) },
        }),
      );
      assert.equal(
        await db.message.count({ where: { conversationId: id } }),
        0,
      );
      assert.equal(
        await db.messageMeta.count({ where: { conversationId: id } }),
        0,
      );
    }
    async function waitForBlockedTransaction() {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        const [row] = await db.$queryRawUnsafe<{ count: number }[]>(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND cardinality(pg_blocking_pids(pid))>0",
        );
        if (row && row.count > 0) return;
        await wait(20);
      }
      assert.fail("old writer never waited on the database policy fence");
    }
    // Roll back the policy toggle while an old-binary insertion waits on it.
    // The writer may succeed only after the rollback, establishing the true
    // activation boundary rather than a racing environment-variable check.
    const rolledBack = randomUUID();
    conversations.push(rolledBack);
    let rollbackWriter: Promise<unknown> | undefined;
    const rollback = new Error("fixture intentional rollback");
    await assert.rejects(
      db.$transaction(
        async (tx) => {
          assert.equal(await setPolicy(tx), 1);
          rollbackWriter = rawCreate(db, rolledBack);
          void rollbackWriter.catch(() => undefined);
          await waitForBlockedTransaction();
          throw rollback;
        },
        { timeout: 8000 },
      ),
      (error) => error === rollback,
    );
    assert.ok(rollbackWriter);
    await rollbackWriter;
    assert.deepEqual(await policy(), { enabled: false, enabledAt: null });
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: rolledBack } }))
        .plaintextWritesClosed,
      false,
    );

    // An old transaction retaining a pre-enable repeatable-read snapshot may
    // never use that stale snapshot to authorize a post-enable legacy INSERT.
    const staleId = randomUUID();
    let releaseStale!: () => void;
    let enteredStale!: () => void;
    const staleRelease = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    const staleReady = new Promise<void>((resolve) => {
      enteredStale = resolve;
    });
    const stale = db.$transaction(
      async (tx) => {
        const result = await tx.$queryRaw<
          { enabled: boolean }[]
        >`SELECT enabled FROM native_mls_creation_policy WHERE id='private-human'`;
        assert.equal(result[0]!.enabled, false);
        enteredStale();
        await staleRelease;
        await rawCreate(tx, staleId);
      },
      { isolationLevel: "RepeatableRead", timeout: 8000 },
    );
    void stale.catch(() => undefined);
    await Promise.race([
      staleReady,
      stale.then(() =>
        assert.fail("old transaction completed before the policy changed"),
      ),
    ]);
    // Commit permanent activation while another old-binary insertion waits.
    const racingId = randomUUID();
    let racing: Promise<unknown> | undefined;
    try {
      await db.$transaction(
        async (tx) => {
          assert.equal(await setPolicy(tx), 1);
          racing = rawCreate(db, racingId);
          void racing.catch(() => undefined);
          await waitForBlockedTransaction();
        },
        { timeout: 8000 },
      );
    } finally {
      releaseStale();
    }
    assert.ok(racing);
    await assert.rejects(racing);
    await assert.rejects(stale);
    await assertAbsent(racingId);
    await assertAbsent(staleId);
    const enabled = await policy();
    assert.equal(enabled.enabled, true);
    assert.ok(enabled.enabledAt instanceof Date);
    for (const action of [
      () =>
        db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=false WHERE id='private-human'`,
      () =>
        db.$executeRaw`UPDATE native_mls_creation_policy SET "enabledAt"=NULL WHERE id='private-human'`,
      () =>
        db.$executeRaw`DELETE FROM native_mls_creation_policy WHERE id='private-human'`,
      () =>
        db.$executeRaw`INSERT INTO native_mls_creation_policy (id,enabled) VALUES ('other',false)`,
    ])
      await assert.rejects(action());
    assert.deepEqual(await policy(), enabled);
    const historicalMetadata = await db.conversation.update({
      where: { id: baseline.id },
      data: {
        announcement: "historical plaintext settings",
        disappearingSeconds: 60,
      },
    });
    assert.equal(
      historicalMetadata.announcement,
      "historical plaintext settings",
    );
    assert.equal(historicalMetadata.disappearingSeconds, 60);

    // Existing historical and Matrix threads keep their original transports;
    // the permanent new-thread rule cannot silently relabel or migrate them.
    assert.deepEqual(await chat(a, true).createDm({ userId: b.ownerId }), {
      conversationId: baseline.id,
      requestPending: false,
      transport: "legacy",
    });
    assert.equal(
      (await chat(a, true).getConversation({ conversationId: baseline.id }))
        .transport,
      "legacy",
    );
    assert.equal(
      (
        await chat(a, true).sendMessage({
          conversationId: baseline.id,
          content: "existing legacy remains explicit",
          clientMessageId: randomUUID(),
        })
      ).content,
      "existing legacy remains explicit",
    );
    assert.deepEqual(await chat(b, true).createDm({ userId: c.ownerId }), {
      conversationId: matrix.id,
      requestPending: false,
      transport: "matrix",
    });
    assert.equal(
      (await chat(b, true).getConversation({ conversationId: matrix.id }))
        .transport,
      "matrix",
    );
    await assert.rejects(
      chat(b, true).sendMessage({
        conversationId: matrix.id,
        content: "Matrix ordinary downgrade",
      }),
    );
    assert.equal(
      await db.secureConversation.count({
        where: { conversationId: matrix.id },
      }),
      1,
    );
    for (const id of [baseline.id, matrix.id])
      await assert.rejects(
        db.$executeRaw`INSERT INTO native_mls_required ("conversationId") VALUES (${id})`,
      );

    // An old application/proxy or a stale deployment has no authority to
    // create a fresh legacy conversation, even with its own closed bit.
    const openId = randomUUID(),
      closedId = randomUUID(),
      oldMatrixId = randomUUID(),
      sameTxId = randomUUID(),
      mutatedId = randomUUID();
    await assert.rejects(rawCreate(db, openId));
    await assert.rejects(rawCreate(db, closedId, true));
    await assert.rejects(
      db.$transaction(async (tx) => {
        await rawCreate(tx, oldMatrixId, true);
        await tx.secureConversation.create({
          data: { conversationId: oldMatrixId },
        });
      }),
    );
    await assert.rejects(
      db.$transaction(async (tx) => {
        await rawCreate(tx, sameTxId);
        // Reject immediately, even before deferred transaction/marker checks.
        await tx.$executeRaw`INSERT INTO "message" (id,"conversationId","senderId",content) VALUES (${randomUUID()},${sameTxId},${a.ownerId},'same transaction old writer')`;
        assert.fail(
          "private plaintext write reached deferred policy enforcement",
        );
      }),
      (error) => !(error instanceof assert.AssertionError),
    );
    await assert.rejects(
      db.$transaction(async (tx) => {
        await rawCreate(tx, mutatedId);
        await tx.conversation.update({
          where: { id: mutatedId },
          data: { plaintextWritesClosed: true },
        });
        await tx.$executeRaw`INSERT INTO native_mls_required ("conversationId") VALUES (${mutatedId})`;
      }),
    );
    for (const id of [openId, closedId, oldMatrixId, sameTxId, mutatedId])
      await assertAbsent(id);
    // A deferred trigger must not be bypassed by rekeying the conversation
    // before its initial INSERT snapshot is checked at COMMIT.
    const originalKey = randomUUID(),
      renamedKey = randomUUID();
    const witnessGuard = (error: unknown) =>
      error instanceof Error &&
      error.message.includes("23514") &&
      error.message.includes("NATIVE_REQUIRED_WITNESS_IMMUTABLE");
    await assert.rejects(
      db.$transaction(async (tx) => {
        await rawCreate(tx, originalKey);
        await tx.$executeRaw`UPDATE "conversation" SET id=${renamedKey} WHERE id=${originalKey}`;
      }),
      witnessGuard,
    );
    await assertAbsent(originalKey);
    await assertAbsent(renamedKey);
    for (const metadata of [
      { announcement: "initial plaintext announcement" },
      { disappearingSeconds: 60 },
      { legacyChatUploadUntil: new Date(Date.now() + 60_000) },
    ]) {
      const id = randomUUID();
      await assert.rejects(
        db.conversation.create({
          data: {
            id,
            type: "group",
            createdById: a.ownerId,
            plaintextWritesClosed: true,
            ...metadata,
            nativeMlsRequired: { create: {} },
          },
        }),
      );
      await assertAbsent(id);
    }
    await assert.rejects(chat(a).createDm({ userId: c.ownerId }));
    await assert.rejects(chat(a).createGroup({ name: "Old binary group" }));
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = "true";
    await assert.rejects(chat(a, true).createDm({ userId: c.ownerId }));
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED = "false";

    // A real native-required DM starts fenced from its first SQL transaction.
    // Simultaneous opposite starts return the same canonical marked thread.
    const [dm, other] = await Promise.all([
      chat(a, true).createDm({ userId: c.ownerId }),
      chat(c, true).createDm({ userId: a.ownerId }),
    ]);
    assert.equal(dm.conversationId, other.conversationId);
    assert.equal(dm.requestPending, false);
    assert.equal(dm.transport, "native-required");
    assert.equal(other.transport, "native-required");
    const ordinary = dm.conversationId;
    conversations.push(ordinary);
    const marker = await assertRequired(ordinary, a);
    await assertRequired(ordinary, c);
    await assertNoLegacyWrite(ordinary, a);
    assert.equal(
      (await chat(c).listConversations()).items.find(
        (row) => row.id === ordinary,
      )?.transport,
      "native-required",
    );
    await assert.rejects(chat(b).getConversation({ conversationId: ordinary }));
    for (const attempt of [
      () =>
        db.conversation.update({
          where: { id: ordinary },
          data: { plaintextWritesClosed: false },
        }),
      () =>
        db.conversation.update({
          where: { id: ordinary },
          data: { type: "channel", isPublic: true },
        }),
      () =>
        db.conversation.update({
          where: { id: ordinary },
          data: { announcement: "raw required plaintext announcement" },
        }),
      () =>
        db.conversation.update({
          where: { id: ordinary },
          data: { disappearingSeconds: 60 },
        }),
      () =>
        db.$executeRaw`DELETE FROM native_mls_required WHERE "conversationId"=${ordinary}`,
      () =>
        db.$executeRaw`UPDATE native_mls_required SET "requiredAt"=(clock_timestamp() AT TIME ZONE 'UTC') WHERE "conversationId"=${ordinary}`,
      () =>
        db.$executeRaw`UPDATE "conversation" SET "nativeMlsCreationWitness"=NULL WHERE id=${ordinary}`,
      () =>
        db.secureConversation.create({ data: { conversationId: ordinary } }),
    ])
      await assert.rejects(attempt());
    for (const version of [1, 2] as const)
      assert.equal(
        (
          await api(a, "challenge", input(a, "status", {}, ordinary), {
            version,
          })
        ).statusCode,
        404,
      );
    const unrequested = await call(a, "status", {}, 200, ordinary);
    assert.equal(unrequested.nativeRequired, true);
    assert.equal(unrequested.plaintextWritesClosed, true);
    assert.equal(unrequested.state, "unrequested");
    assert.equal(unrequested.nativeCutover, null);
    assert.equal(unrequested.cutoverAvailable, false);
    assert.deepEqual(unrequested.activationApprovals, []);
    const active = await activateGroup([a, c], null, ordinary);
    assert.equal(active.status.nativeRequired, true);
    assert.equal(active.status.state, "active");
    assert.equal(active.status.plaintextWritesClosed, true);
    assert.equal(active.status.nativeCutover, null);
    assert.equal(active.status.cutoverAvailable, false);
    assert.deepEqual(active.status.activationApprovals, []);
    const noCutoverFlag = await call(a, "status", {}, 200, ordinary, true);
    assert.equal(noCutoverFlag.nativeRequired, true);
    assert.equal(noCutoverFlag.plaintextWritesClosed, true);
    assert.equal(noCutoverFlag.cutoverAvailable, false);
    assert.deepEqual(noCutoverFlag.activationApprovals, []);
    await call(
      a,
      "approveCutover",
      activation(active.scope, active.groupStateTag),
      [403, 409],
      ordinary,
    );
    const packet = { ...active.scope, receipt: randomUUID(), bytes: opaque() };
    assert.deepEqual(await call(a, "send", packet, 200, ordinary), { seq: 2 });
    const read = await call(
      c,
      "read",
      { ...active.scope, after: 1 },
      200,
      ordinary,
    );
    assert.equal(read.events.length, 1);
    assert.equal(read.events[0].bytes, packet.bytes);
    assert.equal(
      await db.nativeMlsV3Envelope.count({
        where: { conversationId: ordinary },
      }),
      2,
    );
    await assertNoLegacyWrite(ordinary, a);
    assert.deepEqual(await assertRequired(ordinary, a), marker);

    // A recipient retains real control of a request; consent never skips
    // pending ordinary membership merely because the sender has an MLS key.
    await db.user.update({
      where: { id: d.ownerId },
      data: { chatWhoCanMessage: "nobody" },
    });
    const request = await chat(a, true).createDm({ userId: d.ownerId });
    conversations.push(request.conversationId);
    assert.equal(request.requestPending, true);
    assert.equal(request.transport, "native-required");
    const openedRequest = await chat(d, true).createDm({ userId: a.ownerId });
    assert.deepEqual(openedRequest, {
      conversationId: request.conversationId,
      requestPending: true,
      transport: "native-required",
    });
    assert.equal(
      (
        await db.conversationParticipant.findUniqueOrThrow({
          where: {
            conversationId_userId: {
              conversationId: request.conversationId,
              userId: d.ownerId,
            },
          },
        })
      ).status,
      "request",
    );
    await assertRequired(request.conversationId, d);
    await assertNoLegacyWrite(request.conversationId, a);
    for (const candidate of [a, d])
      assert.equal(
        (
          await api(
            candidate,
            "challenge",
            input(candidate, "status", {}, request.conversationId),
          )
        ).statusCode,
        404,
      );
    assert.deepEqual(
      await chat(d).respondRequest({
        conversationId: request.conversationId,
        accept: true,
      }),
      { accepted: true },
    );
    assert.equal(
      (await call(a, "status", {}, 200, request.conversationId)).nativeRequired,
      true,
    );
    const accepted = await activateGroup([a, d], null, request.conversationId);
    assert.equal(accepted.status.state, "active");
    await assertNoLegacyWrite(request.conversationId, d);

    // New private group creation stays fenced while invitations are pending.
    // No silent membership or plaintext transport can bootstrap it.
    const group = (
      await chat(a, true).createGroup({
        name: "Native required group",
        memberIds: [b.ownerId, c.ownerId, e.ownerId],
      })
    ).conversationId;
    conversations.push(group);
    await assertRequired(group, a);
    await assertNoLegacyWrite(group, a);
    const invite = await db.conversationJoinRequest.findUniqueOrThrow({
      where: {
        conversationId_recipientId: {
          conversationId: group,
          recipientId: b.ownerId,
        },
      },
    });
    assert.equal(invite.status, "pending");
    assert.equal(
      await db.conversationParticipant.count({
        where: { conversationId: group },
      }),
      1,
    );
    assert.equal(
      (await api(a, "challenge", input(a, "status", {}, group))).statusCode,
      404,
    );
    assert.deepEqual(
      await db.$transaction((tx) =>
        respondToGroupInvitation(tx, e.ownerId, invite.id, "accept"),
      ),
      { conversationId: null },
    );
    for (const member of [b, c, e]) {
      const row = await db.conversationJoinRequest.findUniqueOrThrow({
        where: {
          conversationId_recipientId: {
            conversationId: group,
            recipientId: member.ownerId,
          },
        },
      });
      assert.deepEqual(
        await db.$transaction((tx) =>
          respondToGroupInvitation(tx, member.ownerId, row.id, "accept"),
        ),
        { conversationId: group },
      );
      await assertRequired(group, member);
    }
    await assert.rejects(
      db.conversationParticipant.create({
        data: {
          conversationId: group,
          userId: d.ownerId,
          status: "active",
          role: "member",
        },
      }),
    );
    const groupActive = await activateGroup([a, b, c, e], null, group);
    assert.equal(groupActive.status.nativeRequired, true);
    assert.equal(groupActive.status.state, "active");
    assert.equal(groupActive.status.cutoverAvailable, false);
    await assertNoLegacyWrite(group, a);

    // Unsupported surfaces remain explicit exclusions, not silently labelled E2EE.
    const channel = (
      await chat(a, true).createChannel({
        name: "Public channel",
        isPublic: true,
      })
    ).conversationId;
    conversations.push(channel);
    assert.equal(
      (await chat(a, true).getConversation({ conversationId: channel }))
        .transport,
      "legacy",
    );
    const space = await db.space.create({
      data: { name: "Fixture space", ownerId: a.ownerId },
    });
    const spaceGroup = (
      await chat(a, true).createGroup({
        name: "Space discussion",
        spaceId: space.id,
      })
    ).conversationId;
    conversations.push(spaceGroup);
    assert.equal(
      (await chat(a, true).getConversation({ conversationId: spaceGroup }))
        .transport,
      "legacy",
    );
    const project = await db.project.create({
      data: {
        ownerId: a.ownerId,
        title: "Project discussion",
        members: { create: { userId: a.ownerId, role: "owner" } },
      },
    });
    projects.push(project.id);
    const projectGroup = (
      await unique(a, true).ensureProjectChat({ projectId: project.id })
    ).conversationId;
    conversations.push(projectGroup);
    assert.equal(
      (await chat(a, true).getConversation({ conversationId: projectGroup }))
        .transport,
      "legacy",
    );
    await assert.rejects(
      db.project.update({
        where: { id: project.id },
        data: { conversationId: null },
      }),
    );
    await assert.rejects(db.project.delete({ where: { id: project.id } }));
    await assert.rejects(
      db.project.update({
        where: { id: project.id },
        data: { conversationId: ordinary },
      }),
    );
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .conversationId,
      projectGroup,
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: spaceGroup },
        data: { spaceId: null },
      }),
    );
    await assert.rejects(
      db.conversation.update({
        where: { id: channel },
        data: { type: "group", isPublic: false },
      }),
    );
    const rekeyedChannel = randomUUID();
    await assert.rejects(
      db.$executeRaw`UPDATE "conversation" SET id=${rekeyedChannel} WHERE id=${channel}`,
      witnessGuard,
    );
    await assertAbsent(rekeyedChannel);
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id: channel } }))
        .type,
      "channel",
    );
    const reclassified = randomUUID();
    await assert.rejects(
      db.$transaction(async (tx) => {
        await rawCreate(tx, reclassified, false, "channel");
        await tx.conversation.update({
          where: { id: reclassified },
          data: { type: "group" },
        });
      }),
    );
    await assertAbsent(reclassified);
    const story = await db.story.create({
      data: {
        userId: e.ownerId,
        text: "Public fixture story",
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    stories.push(story.id);
    const storyPairBefore = await db.conversation.count({
      where: {
        type: "dm",
        AND: [
          { participants: { some: { userId: b.ownerId } } },
          { participants: { some: { userId: e.ownerId } } },
        ],
      },
    });
    await assert.rejects(
      social(b).replyStory({ storyId: story.id, text: "No new plaintext" }),
      (error: unknown) =>
        (error as { code?: string }).code === "PRECONDITION_FAILED",
    );
    await assert.rejects(
      social(b, true).reactStory({ storyId: story.id, emoji: "👍" }),
      (error: unknown) =>
        (error as { code?: string }).code === "PRECONDITION_FAILED",
    );
    assert.equal(
      await db.conversation.count({
        where: {
          type: "dm",
          AND: [
            { participants: { some: { userId: b.ownerId } } },
            { participants: { some: { userId: e.ownerId } } },
          ],
        },
      }),
      storyPairBefore,
    );
    assert.equal(
      await db.storyInteraction.count({
        where: { storyId: story.id, userId: b.ownerId },
      }),
      0,
    );
    assert.deepEqual(await policy(), enabled);
  },
);
