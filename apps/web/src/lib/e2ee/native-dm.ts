import * as Wire from "@wireapp/core-crypto";
import { z } from "zod";
import { nativeDmEnabled } from "./native-dm-config";
import { pilotRuntimeAvailable } from "./pilot-config";
import { getServerOrigin } from "@/lib/server-url";
import {
  base64url,
  decodeBytes,
  peerFingerprint,
  withNativeDevice,
  assertNativeSender,
  type DeviceHandle,
  type DeviceRecord,
} from "./native-dm-device.mjs";
import {
  DurableDmJournal,
  openBrowserJournalStore,
  type Scope,
} from "./native-dm-journal";
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const b64 = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(90000);
const deviceSchema = z.object({
  origin: z.string().url(),
  expectedOwnerId: identifier,
  accountUuid: z.string().uuid(),
  deviceId: z.string().regex(/^[a-f0-9]{16}$/),
  bindingPublicKey: b64,
  mlsPublicKey: b64,
});
const approvalSchema = z.object({
  deviceId: z.string(),
  action: z.enum(["consent", "confirm"]),
  payload: z.string().max(2048),
  transcript: z.string().max(4096),
  signature: b64,
});
const statusSchema = z.object({
  state: z.enum([
    "unrequested",
    "pending",
    "quarantined",
    "active",
    "invalidated",
  ]),
  conversationId: identifier,
  generation: z.number().int().positive().nullable(),
  rosterHash: b64.nullable(),
  coordinatorDeviceId: z.string().nullable(),
  groupId: z
    .string()
    .regex(/^icmls_[a-f0-9]{32}$/)
    .nullable(),
  epoch: z.number().int().nonnegative().nullable(),
  roster: z.array(deviceSchema).max(2),
  peerDevices: z.array(deviceSchema).max(8),
  consentedDeviceIds: z.array(z.string()).max(2),
  confirmedDeviceIds: z.array(z.string()).max(2),
  hasPackage: z.boolean(),
  approvals: z.array(approvalSchema).max(4),
});
const eventSchema = z.object({
  seq: z.number().int().positive(),
  kind: z.enum(["commit", "application"]),
  receipt: z.string().uuid(),
  deviceId: z.string().regex(/^[a-f0-9]{16}$/),
  bytes: b64,
  welcome: b64.nullable(),
});
const readSchema = z.object({ events: z.array(eventSchema).max(16) });
const packageSchema = z.object({ bytes: b64, signature: b64 });
const sequenceSchema = z.object({ seq: z.number().int().positive() });
const messageSchema = z
  .object({
    v: z.literal(1),
    type: z.literal("text"),
    text: z.string().min(1).max(2000),
  })
  .strict();
const idFields = [
  "origin",
  "expectedOwnerId",
  "accountUuid",
  "deviceId",
  "bindingPublicKey",
  "mlsPublicKey",
] as const;
function insist(ok: unknown, message = "NATIVE_MLS_STATE_INVALID"): asserts ok {
  if (!ok) throw Error(message);
}
const same = (a: DeviceRecord, b: DeviceRecord) =>
  idFields.every((k) => a[k] === b[k]);
export type Status = z.infer<typeof statusSchema>;
export type NativeDmAction =
  | { kind: "enroll" | "refresh" }
  | { kind: "request" | "consent"; peerDeviceId: string; fingerprint: string }
  | { kind: "send"; text: string };
export type NativeDmSnapshot = {
  self: DeviceRecord;
  fingerprint: string;
  status: Status;
  peers: Array<{ record: DeviceRecord; fingerprint: string }>;
  messages: Array<{ seq: number; deviceId: string; text: string }>;
  locallyVerified: boolean;
  canSend: boolean;
  recoveredPending: boolean;
};
function localApi() {
  insist(
    nativeDmEnabled() &&
      globalThis.isSecureContext &&
      navigator.serviceWorker &&
      !navigator.serviceWorker.controller,
    "NATIVE_MLS_RUNTIME_UNAVAILABLE",
  );
  const page = new URL(location.origin);
  const api = new URL(getServerOrigin() || location.origin);
  insist(
    ["localhost", "127.0.0.1", "[::1]"].includes(page.hostname) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname) &&
      ["http:", "https:"].includes(api.protocol) &&
      !api.username &&
      !api.password &&
      api.pathname === "/" &&
      !api.search &&
      !api.hash,
    "NATIVE_MLS_PILOT_ONLY_ON_A_TRUSTED_LOCAL_ORIGIN",
  );
  return api.origin;
}
async function callApi(path: string, body: object) {
  const result = await fetch(localApi() + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify(body),
  });
  localApi();
  if (!result.ok) throw Error("NATIVE_MLS_OPERATION_REJECTED");
  const responseBody = await result.json();
  localApi();
  return responseBody;
}
async function digest(text: string) {
  return base64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", encode.encode(text))),
  );
}
async function operation(
  device: DeviceHandle,
  conversationId: string,
  action: string,
  payload: object | string,
) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const payloadDigest = await digest(raw);
  const selectors = {
    expectedOwnerId: device.identity.expectedOwnerId,
    deviceId: device.identity.deviceId,
    conversationId,
    action,
    payloadDigest,
  };
  const prefix = "/api/secure-messages/mls/conversation/";
  const offer = await callApi(prefix + "challenge", selectors);
  const signature = await device.signOperation(
    offer,
    action,
    conversationId,
    payloadDigest,
  );
  return callApi(prefix + "execute", {
    ...selectors,
    challengeId: offer.challengeId,
    signature,
    payload: raw,
  });
}
async function status(device: DeviceHandle, conversationId: string) {
  const result = statusSchema.parse(
    await operation(device, conversationId, "status", {}),
  );
  insist(result.conversationId === conversationId);
  return result;
}
function pair(device: DeviceHandle, value: Status) {
  insist(
    value.generation === 1 &&
      value.rosterHash &&
      value.groupId &&
      value.coordinatorDeviceId &&
      value.roster.length === 2,
    "INVALID_MLS_PAIR",
  );
  const local = value.roster.find(
    (r) => r.deviceId === device.identity.deviceId,
  );
  const peer = value.roster.find(
    (r) => r.deviceId !== device.identity.deviceId,
  );
  insist(
    local &&
      peer &&
      same(local, device.identity) &&
      peer.expectedOwnerId !== local.expectedOwnerId &&
      value.roster.some((r) => r.deviceId === value.coordinatorDeviceId),
    "MLS_DEVICE_ROSTER_CHANGED",
  );
  const scope = {
    ownerId: local.expectedOwnerId,
    deviceId: local.deviceId,
    conversationId: value.conversationId,
    generation: value.generation,
    groupId: value.groupId,
    rosterHash: value.rosterHash,
  };
  return {
    local,
    peer,
    scope,
    initiator: value.coordinatorDeviceId === local.deviceId,
  };
}
async function checkPairHash(value: Status, scope: Scope) {
  const sorted = [...value.roster].sort((a, b) =>
    a.expectedOwnerId < b.expectedOwnerId
      ? -1
      : a.expectedOwnerId > b.expectedOwnerId
        ? 1
        : 0,
  );
  const actual = await digest(
    JSON.stringify([
      scope.conversationId,
      scope.generation,
      scope.groupId,
      sorted.map((record) => idFields.map((field) => record[field])),
    ]),
  );
  insist(actual === scope.rosterHash, "MLS_ROSTER_DIGEST_MISMATCH");
}
async function checkApproval(
  approval: z.infer<typeof approvalSchema>,
  record: DeviceRecord,
  scope: Scope,
) {
  const raw = z
    .tuple([
      z.literal("incommon:native-mls-operation:v1"),
      z.enum(["consent", "confirm"]),
      z.string(),
      identifier,
      b64,
      z.string(),
      identifier,
      z.string(),
      b64,
    ])
    .parse(JSON.parse(approval.transcript));
  const [
    domain,
    action,
    origin,
    owner,
    nonce,
    deviceId,
    conversationId,
    expiresAt,
    payloadDigest,
  ] = raw;
  insist(
    domain === "incommon:native-mls-operation:v1" &&
      action === approval.action &&
      origin === record.origin &&
      owner === record.expectedOwnerId &&
      deviceId === record.deviceId &&
      deviceId === approval.deviceId &&
      conversationId === scope.conversationId,
  );
  decodeBytes(nonce, 32);
  decodeBytes(payloadDigest, 32);
  insist(
    new Date(expiresAt).toISOString() === expiresAt &&
      (await digest(approval.payload)) === payloadDigest,
  );
  const payload = (
    action === "consent"
      ? z.object({ generation: z.number(), rosterHash: z.string() }).strict()
      : z
          .object({
            generation: z.number(),
            rosterHash: z.string(),
            epoch: z.literal(1),
          })
          .strict()
  ).parse(JSON.parse(approval.payload));
  insist(
    payload.generation === scope.generation &&
      payload.rosterHash === scope.rosterHash,
    "SIGNED_APPROVAL_BINDS_A_DIFFERENT_ROSTER",
  );
  const key = await crypto.subtle.importKey(
    "raw",
    decodeBytes(record.bindingPublicKey, 65),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  insist(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decodeBytes(approval.signature, 64),
      encode.encode(approval.transcript),
    ),
    "SIGNED_PEER_APPROVAL_INVALID",
  );
}
async function checkApprovals(
  device: DeviceHandle,
  value: Status,
  scope: Scope,
  requireConfirmed = false,
) {
  await checkPairHash(value, scope);
  const seen = new Set<string>();
  for (const entry of value.approvals) {
    const record = value.roster.find((r) => r.deviceId === entry.deviceId);
    insist(record && !seen.has(entry.deviceId + entry.action));
    if (record.deviceId !== device.identity.deviceId)
      await device.assertPinned(record);
    await checkApproval(entry, record, scope);
    seen.add(entry.deviceId + entry.action);
  }
  for (const record of value.roster) {
    insist(
      seen.has(record.deviceId + "consent") ===
        value.consentedDeviceIds.includes(record.deviceId),
    );
    insist(
      seen.has(record.deviceId + "confirm") ===
        value.confirmedDeviceIds.includes(record.deviceId),
    );
    if (requireConfirmed)
      insist(
        seen.has(record.deviceId + "confirm") &&
          seen.has(record.deviceId + "consent"),
        "PEER_NOT_INDEPENDENTLY_APPROVED",
      );
  }
  return value.roster.every((record) => seen.has(record.deviceId + "consent"));
}
async function verifiedRoster(
  device: DeviceHandle,
  id: Wire.ConversationId,
  peer: DeviceRecord,
  expectedEpoch: number,
  ctx?: Wire.CoreCryptoContext,
) {
  const engine = ctx ?? device.engine;
  insist(
    (await engine.conversationExists(id)) &&
      Number(await engine.conversationEpoch(id)) === expectedEpoch,
    "NATIVE_MLS_EPOCH_UNAVAILABLE",
  );
  if (ctx) await device.assertRoster(ctx, id, [peer]);
  else
    await device.engine.transaction((inner) =>
      device.assertRoster(inner, id, [peer]),
    );
}
async function flush(
  device: DeviceHandle,
  journal: DurableDmJournal,
  scope: Scope,
  id: Wire.ConversationId,
  peer: DeviceRecord,
) {
  const pending = journal.pendingOutbox;
  if (!pending) return;
  insist(journal.phase === "outbox");
  const parsed = z
    .object({ generation: z.number(), bytes: b64 })
    .passthrough()
    .parse(JSON.parse(pending.payload));
  insist(parsed.generation === scope.generation);
  if (pending.action !== "publishPackage")
    await verifiedRoster(device, id, peer, 1);
  const response = await operation(
    device,
    scope.conversationId,
    pending.action,
    pending.payload,
  );
  if (pending.action === "publishPackage") {
    z.strictObject({ published: z.literal(true) }).parse(response);
    await journal.acknowledge();
    return;
  }
  const { seq } = sequenceSchema.parse(response);
  if (pending.action === "commit") insist(seq === 1);
  await journal.acknowledge(seq, {
    seq,
    receipt: pending.receipt,
    bytes: parsed.bytes,
    deviceId: device.identity.deviceId,
    kind: pending.action === "commit" ? "commit" : "application",
  });
}
async function receive(
  device: DeviceHandle,
  journal: DurableDmJournal,
  scope: Scope,
  id: Wire.ConversationId,
  peer: DeviceRecord,
  initiator: boolean,
  applicationReady: boolean,
) {
  const list = readSchema.parse(
    await operation(device, scope.conversationId, "read", {
      generation: scope.generation,
      after: journal.cursor,
    }),
  );
  for (const event of list.events) {
    try {
      insist(
        event.seq === journal.cursor + 1 && journal.phase === "idle",
        "NATIVE_EVENT_SEQUENCE_MISMATCH",
      );
      if (event.deviceId === device.identity.deviceId) {
        insist(event.welcome === null);
        await journal.advanceOwn(event);
        continue;
      }
      insist(event.deviceId === peer.deviceId, "UNEXPECTED_ENVELOPE_SENDER");
      await journal.begin("receive", event.receipt);
      if (event.kind === "commit") {
        insist(
          !initiator &&
            event.seq === 1 &&
            event.welcome &&
            !(await device.engine.conversationExists(id)),
          "UNEXPECTED_MLS_COMMIT",
        );
        const welcome = await Wire.Welcome.create(decodeBytes(event.welcome));
        await device.engine.transaction(async (ctx) => {
          const joined = await ctx.processWelcomeMessage(welcome);
          insist(await joined.equals(id), "UNEXPECTED_MLS_GROUP");
          await verifiedRoster(device, id, peer, 1, ctx);
        });
        await journal.received(event.seq, event.receipt);
      } else {
        insist(
          applicationReady && event.seq > 1 && event.welcome === null,
          "APPLICATION_RECEIVED_BEFORE_VERIFIED_READINESS",
        );
        const cached = await device.engine.transaction(async (ctx) => {
          await verifiedRoster(device, id, peer, 1, ctx);
          const decrypted = await ctx.decryptMessage(
            id,
            decodeBytes(event.bytes),
          );
          insist(
            Wire.DecryptedMessage.ApplicationMessage.instanceOf(decrypted),
            "UNEXPECTED_MLS_APPLICATION_MESSAGE",
          );
          await assertNativeSender(
            decrypted.inner.senderClientId,
            decrypted.inner.identity,
            peer,
          );
          const text = messageSchema.parse(
            JSON.parse(decode.decode(decrypted.inner.plaintext)),
          ).text;
          return journal.protect(text, event.receipt, peer.deviceId);
        });
        await journal.received(event.seq, event.receipt, cached);
      }
    } catch (error) {
      await journal.quarantine();
      throw error;
    }
  }
}
export async function nativeDm(
  ownerId: string,
  conversationId: string,
  action: NativeDmAction,
): Promise<NativeDmSnapshot> {
  identifier.parse(ownerId);
  identifier.parse(conversationId);
  localApi();
  insist(
    nativeDmEnabled() &&
      (await pilotRuntimeAvailable()) &&
      typeof navigator.storage?.getDirectory === "function",
    "NATIVE_MLS_RUNTIME_UNAVAILABLE",
  );
  let captured: { bytes: string; welcome: string } | null = null;
  let stagingCommit = false;
  const transport: Wire.MlsTransport = {
    async sendCommitBundle(bundle) {
      insist(stagingCommit && bundle.welcome, "UNEXPECTED_MLS_COMMIT_DISPATCH");
      const next = {
        bytes: base64url(bundle.commit),
        welcome: base64url(await bundle.welcome.serialize()),
      };
      if (captured)
        insist(
          captured.bytes === next.bytes && captured.welcome === next.welcome,
          "CONFLICTING_STAGED_COMMIT",
        );
      captured = next;
    },
    async prepareForTransport() {
      throw Error("HISTORY_SHARING_UNAVAILABLE");
    },
  };
  const prefix = "/api/secure-messages/mls/device/";
  return withNativeDevice(
    {
      mode: action.kind === "enroll" ? "enroll" : "check",
      ownerId,
      challenge: (body) => callApi(prefix + "challenge", body),
      complete: (body) => callApi(prefix + "complete", body),
      transport,
    },
    async (device) => {
      let value = await status(device, conversationId);
      let recoveredPending = false;
      async function snapshot(
        locallyVerified = false,
        messages: NativeDmSnapshot["messages"] = [],
        canSend = false,
      ): Promise<NativeDmSnapshot> {
        localApi();
        const peers = await Promise.all(
          (value.roster.length
            ? value.roster.filter(
                (r) => r.deviceId !== device.identity.deviceId,
              )
            : value.peerDevices
          ).map(async (record) => ({
            record,
            fingerprint: await peerFingerprint(record),
          })),
        );
        const fingerprint = await peerFingerprint(device.identity);
        localApi();
        return {
          self: device.identity,
          fingerprint,
          status: value,
          peers,
          messages,
          locallyVerified,
          canSend,
          recoveredPending,
        };
      }
      if (action.kind === "request") {
        insist(value.state === "unrequested");
        const peer = value.peerDevices.find(
          (r) => r.deviceId === action.peerDeviceId,
        );
        insist(peer);
        await device.pinPeer(peer, action.fingerprint);
        await operation(device, conversationId, "request", {
          peerDeviceId: peer.deviceId,
        });
        value = await status(device, conversationId);
        return snapshot();
      }
      if (action.kind === "send")
        insist(value.state === "active", "ENCRYPTED_DM_NOT_ACTIVE");
      if (value.state === "unrequested" || value.state === "invalidated")
        return snapshot();
      const { scope, peer, initiator } = pair(device, value);
      await checkPairHash(value, scope);
      if (action.kind === "consent") {
        insist(
          value.state === "pending" && peer.deviceId === action.peerDeviceId,
        );
        await device.pinPeer(peer, action.fingerprint);
        await operation(device, conversationId, "consent", {
          generation: scope.generation,
          rosterHash: scope.rosterHash,
        });
        value = await status(device, conversationId);
        return snapshot(true);
      }
      try {
        await device.assertPinned(peer);
      } catch {
        insist(action.kind !== "send", "VERIFY_PEER_BEFORE_SENDING");
        return snapshot();
      }
      const consented = await checkApprovals(
        device,
        value,
        scope,
        value.state === "active",
      );
      if (!consented) {
        insist(action.kind !== "send");
        return snapshot(true);
      }
      const gid = await Wire.ConversationId.create(
        encode.encode(scope.groupId),
      );
      const store = await openBrowserJournalStore();
      try {
        const existingGroup = await device.engine.conversationExists(gid);
        const journal = await DurableDmJournal.open(
          store,
          scope,
          !existingGroup &&
            (value.state === "pending" ||
              (!initiator && value.state === "quarantined")),
        );
        insist(
          journal.phase !== "quarantine",
          "NATIVE_GENERATION_IS_LOCALLY_QUARANTINED",
        );
        if (journal.phase === "outbox") {
          recoveredPending = journal.pendingOutbox?.action === "send";
          if (recoveredPending)
            insist(
              value.state === "active" &&
                (await checkApprovals(device, value, scope, true)),
            );
          await flush(device, journal, scope, gid, peer);
          value = await status(device, conversationId);
        }
        if (value.state === "pending") {
          if (!initiator && !value.hasPackage) {
            const receipt = await journal.begin("publishPackage");
            try {
              const kp = await device.signKeyPackage(scope);
              await journal.ready(
                "publishPackage",
                JSON.stringify({ generation: scope.generation, ...kp }),
                receipt,
              );
            } catch (error) {
              await journal.quarantine();
              throw error;
            }
            await flush(device, journal, scope, gid, peer);
            value = await status(device, conversationId);
          } else if (initiator && value.hasPackage) {
            const signed = packageSchema.parse(
              await operation(device, conversationId, "claimPackage", {
                generation: scope.generation,
              }),
            );
            const packages = await device.verifiedPackages(
              [{ peer, signed }],
              scope,
            );
            const receipt = await journal.begin("commit");
            try {
              insist(
                !(await device.engine.conversationExists(gid)),
                "MLS_GROUP_ALREADY_EXISTS",
              );
              stagingCommit = true;
              await device.engine.transaction(async (ctx) => {
                await ctx.createConversation(gid, device.credential);
                await ctx.addClientsToConversation(gid, packages);
                await verifiedRoster(device, gid, peer, 1, ctx);
              });
              stagingCommit = false;
              const staged = captured as {
                bytes: string;
                welcome: string;
              } | null;
              insist(staged, "MLS_COMMIT_NOT_STAGED");
              await journal.ready(
                "commit",
                JSON.stringify({
                  generation: scope.generation,
                  receipt,
                  ...staged,
                }),
                receipt,
              );
            } catch (error) {
              stagingCommit = false;
              await journal.quarantine();
              throw error;
            }
            await flush(device, journal, scope, gid, peer);
            value = await status(device, conversationId);
          }
        }
        if (value.state === "quarantined" || value.state === "active") {
          const current = pair(device, value);
          insist(
            current.scope.rosterHash === scope.rosterHash &&
              current.scope.groupId === scope.groupId,
          );
          insist(
            await checkApprovals(
              device,
              value,
              scope,
              value.state === "active",
            ),
          );
          await receive(
            device,
            journal,
            scope,
            gid,
            peer,
            initiator,
            value.state === "active",
          );
          if (journal.cursor >= 1) {
            await verifiedRoster(device, gid, peer, 1);
            if (
              value.state === "quarantined" &&
              !value.confirmedDeviceIds.includes(device.identity.deviceId)
            ) {
              await operation(device, conversationId, "confirm", {
                generation: scope.generation,
                rosterHash: scope.rosterHash,
                epoch: 1,
              });
              value = await status(device, conversationId);
            }
          }
        }
        if (value.state === "active") {
          const current = pair(device, value);
          insist(
            current.scope.rosterHash === scope.rosterHash &&
              current.scope.groupId === scope.groupId,
          );
          insist(await checkApprovals(device, value, scope, true));
          await verifiedRoster(device, gid, peer, 1);
          insist(journal.cursor >= 1);
          if (action.kind === "send" && !recoveredPending) {
            const content = messageSchema.parse({
              v: 1,
              type: "text",
              text: action.text.trim(),
            });
            const receipt = await journal.begin("send");
            try {
              const encrypted = await device.engine.transaction(async (ctx) => {
                await verifiedRoster(device, gid, peer, 1, ctx);
                return ctx.encryptMessage(
                  gid,
                  encode.encode(JSON.stringify(content)),
                );
              });
              const cached = await journal.protect(
                content.text,
                receipt,
                device.identity.deviceId,
              );
              await journal.ready(
                "send",
                JSON.stringify({
                  generation: scope.generation,
                  receipt,
                  bytes: base64url(encrypted),
                }),
                receipt,
                cached,
              );
            } catch (error) {
              await journal.quarantine();
              throw error;
            }
            await flush(device, journal, scope, gid, peer);
            value = await status(device, conversationId);
            insist(
              value.state === "active" &&
                (await checkApprovals(device, value, scope, true)),
            );
          }
          return snapshot(
            true,
            await journal.messages(),
            journal.phase === "idle",
          );
        }
        insist(action.kind !== "send", "ENCRYPTED_DM_NOT_ACTIVE");
        return snapshot(true);
      } finally {
        store.close();
      }
    },
  );
}
