import * as Wire from "@wireapp/core-crypto";
import { z } from "zod";
import { nativeDmEnabled, nativeDmRestartEnabled, nativeDmMediaEnabled } from "./native-dm-config";
import { groupGenerationLedgerKey } from "./native-group-generation";
import { nativeDmMediaPort, NATIVE_DM_MEDIA_MAX_BYTES } from "./native-dm-media";
import { uploadNativeAttachment, readAuthenticatedNativeAttachment, downloadNativeAttachment } from "./native-attachments";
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
import {
  GenerationLedger,
  MAX_NATIVE_DM_GENERATIONS,
  generationLedgerKey,
  sameGeneration,
  type GenerationHead,
} from "./native-dm-generation";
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
const requestApprovalSchema = approvalSchema.extend({
  action: z.literal("request"),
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
const headSchema = z.strictObject({
  generation: z.number().int().positive().max(MAX_NATIVE_DM_GENERATIONS),
  groupId: z.string().regex(/^icmls_[a-f0-9]{32}$/),
  rosterHash: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
});
const successorStatusSchema = statusSchema.extend({
  restartFrom: headSchema.nullable(),
  previous: headSchema.nullable(),
  transitionReceipt: z.string().uuid().nullable(),
  requestApproval: requestApprovalSchema.nullable(),
});
const eventSchema = z.object({
  seq: z.number().int().positive(),
  kind: z.enum(["commit", "application"]),
  receipt: z.string().uuid(),
  deviceId: z.string().regex(/^[a-f0-9]{16}$/),
  bytes: b64,
  welcome: b64.nullable(),
  attachmentIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/)).length(1).optional(),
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
export type Status = z.infer<typeof statusSchema> &
  Partial<
    Pick<
      z.infer<typeof successorStatusSchema>,
      "restartFrom" | "previous" | "transitionReceipt" | "requestApproval"
    >
  >;
export type NativeDmAction =
  | { kind: "enroll" | "refresh" }
  | {
      kind: "request" | "consent";
      peerDeviceId: string;
      fingerprint: string;
      expectedHead?: GenerationHead | null;
    }
  | { kind: "send"; text: string; expectedHead?: GenerationHead | null }
  | { kind: "sendAttachment"; file: File; expectedHead: GenerationHead | null; signal?: AbortSignal }
  | { kind: "downloadAttachment"; seq: number; expectedHead: GenerationHead | null; signal?: AbortSignal };
export type NativeDmSnapshot = {
  self: DeviceRecord;
  fingerprint: string;
  status: Status;
  peers: Array<{ record: DeviceRecord; fingerprint: string }>;
  restartCandidates: Array<{ record: DeviceRecord; fingerprint: string }>;
  restartAvailable: boolean;
  restartAllowed: boolean;
  transitionPending: boolean;
  transitionBlocked: boolean;
  locallyBlocked: boolean;
  messages: Array<{ seq: number; deviceId: string; text: string; attachment?: { name:string; size:number } }>;
  download?: { name:string; blob:Blob };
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
  const protocol = nativeDmRestartEnabled() ? 2 : 1;
  const prefix =
    protocol === 2
      ? "/api/secure-messages/mls/conversation-v2/"
      : "/api/secure-messages/mls/conversation/";
  const offer = await callApi(prefix + "challenge", selectors);
  const signature = await device.signOperation(
    offer,
    action,
    conversationId,
    payloadDigest,
    protocol,
  );
  return callApi(prefix + "execute", {
    ...selectors,
    challengeId: offer.challengeId,
    signature,
    payload: raw,
  });
}
async function parseStatus(
  raw: unknown,
  conversationId: string,
  ledger?: GenerationLedger,
) {
  const result: Status = ledger
    ? successorStatusSchema.parse(raw)
    : statusSchema.parse(raw);
  insist(result.conversationId === conversationId);
  if (ledger) {
    const value = successorStatusSchema.parse(result);
    if (["pending", "quarantined", "active"].includes(value.state)) {
      insist(
        value.restartFrom &&
          value.generation &&
          value.groupId &&
          value.rosterHash &&
          sameGeneration(value.restartFrom, {
            generation: value.generation,
            groupId: value.groupId,
            rosterHash: value.rosterHash,
          }) &&
          value.transitionReceipt &&
          value.roster.length === 2,
      );
      const coordinator = value.roster.find(
        (record) => record.deviceId === value.coordinatorDeviceId,
      );
      insist(coordinator && value.requestApproval);
      const scope: Scope = {
        ...value.restartFrom,
        protocol: 2,
        ownerId: coordinator.expectedOwnerId,
        deviceId: coordinator.deviceId,
        conversationId,
      };
      await checkPairHash(value, scope);
      await checkRequestApproval(value, scope, coordinator);
    } else
      insist(
        value.generation === null &&
          value.groupId === null &&
          value.rosterHash === null &&
          value.transitionReceipt === null &&
          value.requestApproval === null &&
          value.roster.length === 0 &&
          value.coordinatorDeviceId === null &&
          value.approvals.length === 0,
      );
    await ledger.observe(value);
  }
  return result;
}
async function status(
  device: DeviceHandle,
  conversationId: string,
  ledger?: GenerationLedger,
) {
  return parseStatus(
    await operation(device, conversationId, "status", {}),
    conversationId,
    ledger,
  );
}
function scoped<T extends object>(scope: Scope, extra: T) {
  const fields =
    scope.protocol === 2
      ? {
          generation: scope.generation,
          groupId: scope.groupId,
          rosterHash: scope.rosterHash,
        }
      : { generation: scope.generation };
  return { ...fields, ...extra };
}
function mediaScope(scope:Scope){
  insist(scope.protocol===2,"NATIVE_MLS_MEDIA_UNAVAILABLE");
  return {conversationId:scope.conversationId,generation:scope.generation,groupId:scope.groupId,rosterHash:scope.rosterHash,epoch:1 as const};
}
function mediaDescriptor(raw:Uint8Array,id:string){
  const parsed=readAuthenticatedNativeAttachment(raw);
  insist(parsed&&parsed.attachment.id===id&&parsed.attachment.size<=NATIVE_DM_MEDIA_MAX_BYTES,"NATIVE_MLS_MEDIA_DESCRIPTOR_MISMATCH");
  return parsed;
}
function assertCurrent(value: Status, scope: Scope) {
  insist(
    value.generation === scope.generation &&
      value.groupId === scope.groupId &&
      value.rosterHash === scope.rosterHash,
    "NATIVE_GENERATION_CHANGED_DURING_OPERATION",
  );
}
function pair(device: DeviceHandle, value: Status) {
  insist(
    value.generation !== null &&
      Number.isSafeInteger(value.generation) &&
      value.generation > 0 &&
      (nativeDmRestartEnabled() || value.generation === 1) &&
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
  const scope: Scope = {
    ...(nativeDmRestartEnabled() ? { protocol: 2 as const } : {}),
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
  const rows = sorted.map((record) => idFields.map((field) => record[field]));
  const predecessor = value.previous;
  const actual = await digest(
    JSON.stringify(
      scope.protocol === 2
        ? [
            "incommon:native-mls-dm-roster:v2",
            scope.conversationId,
            scope.generation,
            scope.groupId,
            predecessor
              ? [
                  predecessor.generation,
                  predecessor.groupId,
                  predecessor.rosterHash,
                ]
              : null,
            value.coordinatorDeviceId,
            rows,
          ]
        : [scope.conversationId, scope.generation, scope.groupId, rows],
    ),
  );
  insist(actual === scope.rosterHash, "MLS_ROSTER_DIGEST_MISMATCH");
}
/** Verify the exact operation transcript retained by the relay. The selected
 * device record is only a candidate until its fingerprint was compared over
 * an independent channel; these signatures cannot replace peer verification. */
async function verifyOperationProof(
  approval:
    z.infer<typeof approvalSchema> | z.infer<typeof requestApprovalSchema>,
  record: DeviceRecord,
  scope: Scope,
) {
  const domain =
    scope.protocol === 2
      ? "incommon:native-mls-operation:v2"
      : "incommon:native-mls-operation:v1";
  const raw = z
    .tuple([
      z.literal(domain),
      z.enum(["request", "consent", "confirm"]),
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
    ,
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
  const parsed: unknown = JSON.parse(approval.payload);
  insist(
    JSON.stringify(parsed) === approval.payload,
    "NONCANONICAL_SIGNED_MLS_PAYLOAD",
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
  return parsed;
}
async function checkRequestApproval(
  value: Status,
  scope: Scope,
  coordinator: DeviceRecord,
) {
  insist(
    value.requestApproval &&
      value.previous !== undefined &&
      value.transitionReceipt,
  );
  const payload = z
    .strictObject({
      peerDeviceId: z.string().regex(/^[a-f0-9]{16}$/),
      receipt: z.string().uuid(),
      previous: headSchema.nullable(),
    })
    .parse(
      await verifyOperationProof(value.requestApproval, coordinator, scope),
    );
  insist(
    payload.receipt === value.transitionReceipt &&
      sameGeneration(payload.previous, value.previous) &&
      value.roster.some(
        (r) =>
          r.deviceId !== coordinator.deviceId &&
          r.deviceId === payload.peerDeviceId &&
          r.expectedOwnerId !== coordinator.expectedOwnerId,
      ),
    "SIGNED_REQUEST_BINDS_A_DIFFERENT_TRANSITION",
  );
}
async function checkApproval(
  approval: z.infer<typeof approvalSchema>,
  record: DeviceRecord,
  scope: Scope,
) {
  const payloadShape =
    scope.protocol === 2
      ? {
          generation: z.number(),
          groupId: z.literal(scope.groupId),
          rosterHash: z.string(),
        }
      : { generation: z.number(), rosterHash: z.string() };
  const payload = (
    approval.action === "consent"
      ? z.strictObject(payloadShape)
      : z.strictObject({ ...payloadShape, epoch: z.literal(1) })
  ).parse(await verifyOperationProof(approval, record, scope));
  insist(
    payload.generation === scope.generation &&
      payload.rosterHash === scope.rosterHash,
    "SIGNED_APPROVAL_BINDS_A_DIFFERENT_ROSTER",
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
    .object({ generation: z.number(), bytes: b64, attachmentIds:z.array(z.string()).length(1).optional() })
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
    ...(parsed.attachmentIds?{attachmentIds:parsed.attachmentIds}:{}),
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
    await operation(
      device,
      scope.conversationId,
      "read",
      scoped(scope, { after: journal.cursor }),
    ),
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
            event.welcome && !event.attachmentIds &&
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
          const plaintext=decrypted.inner.plaintext;
          try {
            if(event.attachmentIds){
              insist(scope.protocol===2,"NATIVE_MLS_MEDIA_DESCRIPTOR_MISMATCH");
              const attachmentId=event.attachmentIds[0]!;
              mediaDescriptor(plaintext,attachmentId);
              return await journal.protect(decode.decode(plaintext),event.receipt,peer.deviceId,attachmentId);
            }
            const text = messageSchema.parse(JSON.parse(decode.decode(plaintext))).text;
            return await journal.protect(text,event.receipt,peer.deviceId);
          } finally {plaintext.fill(0);}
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
      const store = await openBrowserJournalStore();
      try {
        insist(!(await store.loadGroupGeneration(groupGenerationLedgerKey(ownerId,device.identity.deviceId,conversationId))) && !(await store.hasV3Journal(ownerId,device.identity.deviceId,conversationId)), "NATIVE_GENERATION_NO_V2_FALLBACK");
        if (!nativeDmRestartEnabled())
          insist(
            !(await store.loadGeneration(
              generationLedgerKey(
                ownerId,
                device.identity.deviceId,
                conversationId,
              ),
            )) &&
              !(await store.hasV2Journal(
                ownerId,
                device.identity.deviceId,
                conversationId,
              )),
            "NATIVE_GENERATION_NO_V1_FALLBACK",
          );
        const ledger = nativeDmRestartEnabled()
          ? await GenerationLedger.open(
              store,
              ownerId,
              device.identity.deviceId,
              conversationId,
              await store.legacyHead(
                ownerId,
                device.identity.deviceId,
                conversationId,
              ),
              await store.hasV2Journal(
                ownerId,
                device.identity.deviceId,
                conversationId,
              ),
            )
          : undefined;
        let value = await status(device, conversationId, ledger);
        const refreshStatus = async (scope?: Scope) => {
          const next = await status(device, conversationId, ledger);
          if (scope) assertCurrent(next, scope);
          return next;
        };
        let recoveredPending = false;
        const contentAction=action.kind==="send"||action.kind==="sendAttachment"||action.kind==="downloadAttachment";
        if(action.kind==="sendAttachment"||action.kind==="downloadAttachment") insist(nativeDmMediaEnabled()&&!action.signal?.aborted,"NATIVE_MLS_MEDIA_UNAVAILABLE");
        async function snapshot(
          locallyVerified = false,
          messages: NativeDmSnapshot["messages"] = [],
          canSend = false,
          locallyBlocked = false,
        ): Promise<NativeDmSnapshot> {
          localApi();
          insist(!canSend || !ledger || (!ledger.blocked && !ledger.pending));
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
          const restartCandidates = ledger
            ? await Promise.all(
                value.peerDevices.map(async (record) => ({
                  record,
                  fingerprint: await peerFingerprint(record),
                })),
              )
            : [];
          const fingerprint = await peerFingerprint(device.identity);
          localApi();
          return {
            self: device.identity,
            fingerprint,
            status: value,
            peers,
            restartCandidates,
            restartAvailable: ledger !== undefined,
            restartAllowed: Boolean(
              ledger &&
              (ledger.head?.generation ?? 0) < MAX_NATIVE_DM_GENERATIONS,
            ),
            transitionPending: Boolean(ledger?.pending && !ledger.blocked),
            transitionBlocked: Boolean(ledger?.blocked),
            locallyBlocked: locallyBlocked || Boolean(ledger?.blocked),
            messages,
            locallyVerified,
            canSend,
            recoveredPending,
          };
        }
        if (ledger?.pending) {
          // Retry only on explicit Refresh, with the exact persisted prior intent.
          insist(
            action.kind === "refresh",
            "NATIVE_GENERATION_REQUEST_PENDING",
          );
          const pending = ledger.pending;
          try {
            value = await parseStatus(
              await operation(device, conversationId, "request", pending),
              conversationId,
              ledger,
            );
            insist(
              value.transitionReceipt === pending.receipt && !ledger.pending,
              "NATIVE_GENERATION_REQUEST_NOT_ACKNOWLEDGED",
            );
            return snapshot();
          } catch {
            return snapshot(false, [], false, true);
          }
        }
        if (
          ledger &&
          (action.kind === "request" ||
            action.kind === "consent" ||
            contentAction)
        ) {
          insist(
            action.expectedHead !== undefined &&
              sameGeneration(action.expectedHead, ledger.head),
            "NATIVE_GENERATION_CHANGED_DURING_OPERATION",
          );
        }
        if (action.kind === "request") {
          insist(ledger || value.state === "unrequested");
          const peer = value.peerDevices.find(
            (r) => r.deviceId === action.peerDeviceId,
          );
          insist(peer);
          await device.pinPeer(peer, action.fingerprint);
          if (ledger) {
            const pending = await ledger.begin(
              peer.deviceId,
              action.expectedHead!,
            );
            try {
              value = await parseStatus(
                await operation(device, conversationId, "request", pending),
                conversationId,
                ledger,
              );
              insist(
                value.transitionReceipt === pending.receipt && !ledger.pending,
                "NATIVE_GENERATION_REQUEST_NOT_ACKNOWLEDGED",
              );
            } catch {
              return snapshot(false, [], false, true);
            }
          } else {
            await operation(device, conversationId, "request", {
              peerDeviceId: peer.deviceId,
            });
            value = await refreshStatus();
          }
          return snapshot();
        }
        if (contentAction)
          insist(value.state === "active", "ENCRYPTED_DM_NOT_ACTIVE");
        if (value.state === "unrequested" || value.state === "invalidated")
          return snapshot();
        try {
          const { scope, peer, initiator } = pair(device, value);
          await checkPairHash(value, scope);
          if (action.kind === "consent") {
            insist(
              value.state === "pending" &&
                peer.deviceId === action.peerDeviceId,
            );
            await device.pinPeer(peer, action.fingerprint);
            await operation(
              device,
              conversationId,
              "consent",
              scoped(scope, { rosterHash: scope.rosterHash }),
            );
            value = await refreshStatus(scope);
            return snapshot(true);
          }
          try {
            await device.assertPinned(peer);
          } catch {
            insist(!contentAction, "VERIFY_PEER_BEFORE_SENDING");
            return snapshot();
          }
          const consented = await checkApprovals(
            device,
            value,
            scope,
            value.state === "active",
          );
          if (!consented) {
            insist(!contentAction);
            return snapshot(true);
          }
          const gid = await Wire.ConversationId.create(
            encode.encode(scope.groupId),
          );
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
            value = await refreshStatus(scope);
          }
          if (value.state === "pending") {
            if (!initiator && !value.hasPackage) {
              const receipt = await journal.begin("publishPackage");
              try {
                const kp = await device.signKeyPackage(scope);
                await journal.ready(
                  "publishPackage",
                  JSON.stringify(scoped(scope, kp)),
                  receipt,
                );
              } catch (error) {
                await journal.quarantine();
                throw error;
              }
              await flush(device, journal, scope, gid, peer);
              value = await refreshStatus(scope);
            } else if (initiator && value.hasPackage) {
              const signed = packageSchema.parse(
                await operation(
                  device,
                  conversationId,
                  "claimPackage",
                  scoped(scope, {}),
                ),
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
                  JSON.stringify(scoped(scope, { receipt, ...staged })),
                  receipt,
                );
              } catch (error) {
                stagingCommit = false;
                await journal.quarantine();
                throw error;
              }
              await flush(device, journal, scope, gid, peer);
              value = await refreshStatus(scope);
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
                await operation(
                  device,
                  conversationId,
                  "confirm",
                  scoped(scope, { rosterHash: scope.rosterHash, epoch: 1 }),
                );
                value = await refreshStatus(scope);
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
            if ((action.kind === "send" || action.kind === "sendAttachment") && !recoveredPending) {
              let plaintext:Uint8Array<ArrayBuffer>;
              let cacheText:string;
              let attachmentId:string|undefined;
              if(action.kind==="sendAttachment"){
                insist(nativeDmMediaEnabled()&&action.file.size>0&&action.file.size<=NATIVE_DM_MEDIA_MAX_BYTES&&!action.signal?.aborted,"NATIVE_MLS_MEDIA_UNAVAILABLE");
                // Upload before touching the MLS ratchet. An uncertain upload
                // can expire, but cannot leave an ambiguous encrypted send.
                plaintext=await uploadNativeAttachment(action.file,nativeDmMediaPort({device,scope:mediaScope(scope),apiOrigin:localApi}),action.signal);
                try{
                  const parsed=readAuthenticatedNativeAttachment(plaintext);insist(parsed&&parsed.attachment.size<=NATIVE_DM_MEDIA_MAX_BYTES);
                  attachmentId=parsed.attachment.id;cacheText=decode.decode(plaintext);
                  value=await refreshStatus(scope);insist(value.state==="active"&&await checkApprovals(device,value,scope,true)&&!action.signal?.aborted);
                }catch(error){plaintext.fill(0);throw error;}
              }else{
                const content=messageSchema.parse({v:1,type:"text",text:action.text.trim()});cacheText=content.text;
                plaintext=encode.encode(JSON.stringify(content));
              }
              try {
                const receipt = await journal.begin("send");
                try {
                  const encrypted=await device.engine.transaction(async(ctx)=>{
                    await verifiedRoster(device,gid,peer,1,ctx);return ctx.encryptMessage(gid,plaintext);
                  });
                  const cached=await journal.protect(cacheText,receipt,device.identity.deviceId,attachmentId);
                  await journal.ready("send",JSON.stringify(scoped(scope,{receipt,bytes:base64url(encrypted),...(attachmentId?{attachmentIds:[attachmentId]}:{})})),receipt,cached);
                } catch(error){await journal.quarantine();throw error;}
                await flush(device,journal,scope,gid,peer);
                value=await refreshStatus(scope);insist(value.state==="active"&&await checkApprovals(device,value,scope,true));
              } finally {plaintext.fill(0);}
            }
            const records=await journal.messageRecords();
            // Never project a decryption key, IV, digest or descriptor to React or the message timeline.
            const messages:NativeDmSnapshot["messages"]=records.map(entry=>{
              if(!entry.attachmentId)return {seq:entry.seq,deviceId:entry.deviceId,text:entry.text};
              const raw=encode.encode(entry.text);
              try{const parsed=mediaDescriptor(raw,entry.attachmentId).attachment;return {seq:entry.seq,deviceId:entry.deviceId,text:parsed.name,attachment:{name:parsed.name,size:parsed.size}};}
              finally{raw.fill(0);}
            });
            let download:NativeDmSnapshot["download"];
            if(action.kind==="downloadAttachment"){
              insist(nativeDmMediaEnabled()&&!action.signal?.aborted&&Number.isSafeInteger(action.seq)&&!recoveredPending,"NATIVE_MLS_MEDIA_UNAVAILABLE");
              const entry=records.find(item=>item.seq===action.seq);insist(entry?.attachmentId,"NATIVE_MLS_MEDIA_UNAVAILABLE");
              const raw=encode.encode(entry.text);
              try{
                mediaDescriptor(raw,entry.attachmentId);
                download=await downloadNativeAttachment(raw,nativeDmMediaPort({device,scope:mediaScope(scope),apiOrigin:localApi,
                  delivery:{id:entry.attachmentId,receipt:entry.receipt,seq:entry.seq}}),action.signal);
              }finally{raw.fill(0);}
              insist(!action.signal?.aborted);
            }
            if (ledger) {
              value = await refreshStatus(scope);
              insist(
                value.state === "active" &&
                  (await checkApprovals(device, value, scope, true)),
              );
            }
            const result=await snapshot(true,messages,journal.phase==="idle");
            return download?{...result,download}:result;
          }
          insist(!contentAction, "ENCRYPTED_DM_NOT_ACTIVE");
          return snapshot(true);
        } catch (error) {
          if (
            !ledger ||
            (action.kind !== "refresh" && action.kind !== "enroll")
          )
            throw error;
          // Metadata may allow an explicit new generation, but never render or
          // send from the ambiguous predecessor. Re-observe the current head
          // before exposing controls; a conflicting ledger stays quarantined.
          value = await refreshStatus();
          return snapshot(false, [], false, true);
        }
      } finally {
        store.close();
      }
    },
  );
}
