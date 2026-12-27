import * as Wire from "@wireapp/core-crypto";
import { z } from "zod";
import {
  nativeApiOrigin,
  nativeGroupEnabled,
  nativeGroupMediaStatusAllowed,
  nativeGroupCutoverEnabled,
  nativeGroupWide16Enabled,
  nativeProductionDmEnabled,
} from "./native-dm-config";
import {
  nativeDmMediaPort,
  NATIVE_DM_MEDIA_MAX_BYTES,
} from "./native-dm-media";
import {
  uploadNativeAttachment,
  readAuthenticatedNativeAttachment,
  downloadNativeAttachment,
} from "./native-attachments";
import { pilotRuntimeAvailable } from "./pilot-config";
import { getServerOrigin } from "@/lib/server-url";
import { readStoredThreadTransport, storeClosedThreadTransport } from "./native-thread-transport";
import {
  base64url,
  decodeBytes,
  peerFingerprint,
  withNativeDevice,
  withNativeGroupDevice,
  assertNativeSender,
  type DeviceHandle,
  type DeviceRecord,
} from "./native-dm-device.mjs";
import {
  DurableDmJournal,
  openBrowserJournalStore,
  NATIVE_HISTORY_MAX,
  NATIVE_HISTORY_PAGE,
  type Scope,
} from "./native-dm-journal";
import {
  GenerationLedger,
  MAX_NATIVE_DM_GENERATIONS,
  generationLedgerKey,
  sameGeneration,
  type GenerationHead,
} from "./native-dm-generation";
import {
  GroupGenerationLedger,
  MAX_WIDE_GROUP_DEVICES,
  capacityForSelection,
  type NativeGroupCapacityTier,
  groupGenerationLedgerKey,
} from "./native-group-generation";
import { noRosterPins } from "./native-peer-pin-history";
import { verifyRosterFingerprints } from "./native-peer-verification";
import { CutoverLedger, type CutoverPayload } from "./native-cutover-ledger";
import {
  canonicalPolicyTime,
  nativeRequiredLegacyPolicy,
  NATIVE_EXISTING_POLICY_ID,
  sameNativeRequiredLegacyPolicy,
  validNativeRequiredLegacyArchive,
  validPolicyGeneration,
  type NativeRequiredLegacyPolicy,
} from "./native-legacy-policy";
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const stateTagSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const deviceIdSchema = z.string().regex(/^[a-f0-9]{16}$/);
const selectedIdsSchema = z
  .array(deviceIdSchema)
  .min(2)
  .max(MAX_WIDE_GROUP_DEVICES);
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
const activationApprovalSchema = approvalSchema.extend({
  action: z.literal("approveCutover"),
});
const statusSchema = z.object({
  mediaV1Available: z.literal(true).optional(),
  asyncSetupAvailable: z.literal(true).optional(),
  asyncSetup: z.literal("async-v1").optional(),
  wide16Available: z.literal(true).optional(),
  capacityTier: z.literal("wide16").optional(),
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
  roster: z.array(deviceSchema).max(MAX_WIDE_GROUP_DEVICES),
  peerDevices: z.array(deviceSchema).max(64),
  eligibleMembers: z
    .array(
      z.object({ ownerId: identifier, devices: z.array(deviceSchema).max(8) }),
    )
    .min(2)
    .max(8),
  consentedDeviceIds: z.array(deviceIdSchema).max(MAX_WIDE_GROUP_DEVICES),
  confirmedDeviceIds: z.array(deviceIdSchema).max(MAX_WIDE_GROUP_DEVICES),
  publishedDeviceIds: z.array(deviceIdSchema).max(MAX_WIDE_GROUP_DEVICES - 1),
  claimedDeviceIds: z.array(deviceIdSchema).max(MAX_WIDE_GROUP_DEVICES - 1),
  hasPackage: z.boolean(),
  approvals: z.array(approvalSchema).max(MAX_WIDE_GROUP_DEVICES * 2),
});
const headSchema = z.strictObject({
  generation: z.number().int().positive().max(MAX_NATIVE_DM_GENERATIONS),
  groupId: z.string().regex(/^icmls_[a-f0-9]{32}$/),
  rosterHash: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
});
const requiredLegacyPolicySchema = z.strictObject({
  policyId: z.literal(NATIVE_EXISTING_POLICY_ID),
  archiveClosedAt: z.string().refine(canonicalPolicyTime),
});
const requiredLegacyArchiveSchema = requiredLegacyPolicySchema.extend({
  requiredAt: z.string().refine(canonicalPolicyTime),
  legacyUploadDrainUntil: z.string().refine(canonicalPolicyTime).nullable(),
  predecessor: headSchema.nullable(),
}).strict();
const successorStatusSchema = statusSchema.extend({
  restartFrom: headSchema.nullable(),
  previous: headSchema.nullable(),
  transitionReceipt: z.string().uuid().nullable(),
  requestApproval: requestApprovalSchema.nullable(),
  caller: deviceSchema,
  plaintextWritesClosed: z.boolean(),
  nativeRequired: z.boolean(),
  nativeRequiredLegacy: z.boolean(),
  nativeRequiredLegacyArchive: requiredLegacyArchiveSchema.nullable(),
  legacyUploadDrainPending: z.boolean(),
  nativeCutover: headSchema
    .extend({
      archiveClosedAt: z.string().refine((value) => {
        try {
          return new Date(value).toISOString() === value;
        } catch {
          return false;
        }
      }),
    })
    .nullable(),
  cutoverAvailable: z.boolean(),
  cutoverBlocked: z
    .enum(["pending_legacy_writes", "competing_transport"])
    .nullable(),
  activationApprovedDeviceIds: z
    .array(deviceIdSchema)
    .max(MAX_WIDE_GROUP_DEVICES),
  activationApprovals: z
    .array(activationApprovalSchema)
    .max(MAX_WIDE_GROUP_DEVICES),
});
const cutoverPayloadSchema = headSchema.extend({
  epoch: z.literal(1),
  groupStateTag: stateTagSchema,
  receipt: z
    .string()
    .uuid()
    .refine((value) => value === value.toLowerCase()),
  expectedPlaintextWritesClosed: z.literal(false),
  intent: z.literal("close-legacy-plaintext"),
  approvalWindow: z.literal("24h").optional(),
});
const eventSchema = z.object({
  seq: z.number().int().positive(),
  kind: z.enum(["commit", "application"]),
  receipt: z.string().uuid(),
  deviceId: z.string().regex(/^[a-f0-9]{16}$/),
  bytes: b64,
  welcome: b64.nullable(),
  attachmentIds: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/))
    .length(1)
    .optional(),
});
const readSchema = z.object({ events: z.array(eventSchema).max(16) });
const packageSchema = z.strictObject({
  packages: z
    .array(
      z.strictObject({ deviceId: deviceIdSchema, bytes: b64, signature: b64 }),
    )
    .min(1)
    .max(MAX_WIDE_GROUP_DEVICES - 1),
});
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
export type GroupStatus = z.infer<typeof successorStatusSchema>;
export type NativeGroupAction = (
  | { kind: "enroll" | "refresh" | "poll" }
  | {
      kind: "request";
      selectedDeviceIds: string[];
      capacityTier?: NativeGroupCapacityTier;
      fingerprints: Record<string, string>;
      firstUseDeviceIds?: string[];
      expectedHead: GenerationHead | null;
    }
  | {
      kind: "consent";
      fingerprints: Record<string, string>;
      firstUseDeviceIds?: string[];
      expectedHead: GenerationHead | null;
    }
  | {
      kind: "approveCutover";
      expectedHead: GenerationHead | null;
      acknowledged: true;
    }
  | { kind: "send"; text: string; expectedHead: GenerationHead | null }
  | { kind: "history"; expectedHead: GenerationHead | null }
  | {
      kind: "sendAttachment";
      file: File;
      expectedHead: GenerationHead | null;
      signal?: AbortSignal;
    }
  | {
      kind: "downloadAttachment";
      seq: number;
      expectedHead: GenerationHead | null;
      signal?: AbortSignal;
    }
) & {
  /** View only: no extra relay access and no change to the 500-entry local cache. */
  historyLimit?: number;
  requireNativeRequired?: true;
  requireNativeRequiredLegacy?: true;
  /** A request click made before the policy fence must not create a new group. */
  expectedNativeRequiredLegacyPolicy?: NativeRequiredLegacyPolicy;
};
export type NativeGroupSnapshot = {
  self: DeviceRecord;
  fingerprint: string;
  status: GroupStatus;
  peers: Array<{ record: DeviceRecord; fingerprint: string }>;
  restartCandidates: Array<{ record: DeviceRecord; fingerprint: string }>;
  /** IDs proved by this browser’s exact local identity pins, never the relay. */
  pinnedDeviceIds: string[];
  trustedDeviceIds?: string[];
  firstUseDeviceIds?: string[];
  changedDeviceIds?: string[];
  tofuEnabled?: boolean;
  tofuDeviceIds?: string[];
  restartAvailable: boolean;
  restartAllowed: boolean;
  transitionPending: boolean;
  transitionBlocked: boolean;
  locallyBlocked: boolean;
  messages: Array<{
    seq: number;
    deviceId: string;
    text: string;
    attachment?: { name: string; size: number };
  }>;
  download?: { name: string; blob: Blob };
  hasEarlierMessages: boolean;
  locallyVerified: boolean;
  canSend: boolean;
  recoveredPending: boolean;
  cutoverPending: boolean;
  cutoverExpired: boolean;
  cutoverNeedsStepUp: boolean;
  requestNeedsStepUp: boolean;
};
function localApi() {
  insist(nativeGroupEnabled(), "NATIVE_MLS_RUNTIME_UNAVAILABLE");
  const origin = nativeApiOrigin(getServerOrigin() || (typeof location !== "undefined" ? location.origin : ""), "group");
  insist(origin, "NATIVE_MLS_RUNTIME_UNAVAILABLE");
  return origin;
}
async function callApi(path: string, body: object) {
  const apiOrigin = localApi();
  const verifyOrigin = () => insist(localApi() === apiOrigin, "NATIVE_MLS_RUNTIME_UNAVAILABLE");
  const result = await fetch(apiOrigin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify(body),
  });
  verifyOrigin();
  if (!result.ok) {
    const problem = await result.json().catch(() => null);
    verifyOrigin();
    if (result.status === 403 && problem?.error === "step_up_required")
      throw Error("NATIVE_CUTOVER_STEP_UP_REQUIRED");
    if (result.status === 409 && problem?.error === "cutover_approval_expired")
      throw Error("NATIVE_CUTOVER_APPROVAL_EXPIRED");
    if (result.status === 409 && problem?.error === "recovery_required")
      throw Error("NATIVE_ACCOUNT_RECOVERY_REQUIRED");
    if (result.status === 409 && problem?.error === "native_policy_pending") {
      // The authenticated V3 route denies pre-marker work. Persist the
      // account/thread closure high-water even before a Wire engine opens.
      insist(path.startsWith("/api/secure-messages/mls/conversation-v3/"));
      const target = z.object({ expectedOwnerId: identifier, conversationId: identifier }).parse(body);
      insist(
        storeClosedThreadTransport(target.expectedOwnerId, target.conversationId, "native-policy-required") === "native-policy-required",
        "NATIVE_CUTOVER_QUARANTINED",
      );
      throw Error("NATIVE_REQUIRED_POLICY_PENDING");
    }
    throw Error("NATIVE_MLS_OPERATION_REJECTED");
  }
  const responseBody = await result.json();
  verifyOrigin();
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
  const protocol = 3;
  const prefix = "/api/secure-messages/mls/conversation-v3/";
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
const ordered = (records: DeviceRecord[]) =>
  [...records].sort((a, b) =>
    a.expectedOwnerId < b.expectedOwnerId
      ? -1
      : a.expectedOwnerId > b.expectedOwnerId
        ? 1
        : a.deviceId < b.deviceId
          ? -1
          : a.deviceId > b.deviceId
            ? 1
            : 0,
  );
const unique = (values: string[]) => new Set(values).size === values.length;
const exactSet = (actual: string[], expected: string[]) =>
  unique(actual) &&
  actual.length === expected.length &&
  actual.every((id) => expected.includes(id));
function validateCandidates(value: GroupStatus, self: DeviceRecord) {
  const owners = value.eligibleMembers.map((member) => member.ownerId);
  insist(
    unique(owners) && owners.includes(self.expectedOwnerId) &&
      owners.length <= (value.wide16Available ? 8 : 4) &&
      (!value.wide16Available || (value.nativeRequiredLegacy && value.nativeRequiredLegacyArchive)) &&
      (!value.capacityTier || value.wide16Available),
    "INVALID_MLS_GROUP_MEMBERSHIP",
  );
  for (const member of value.eligibleMembers)
    insist(
      member.devices.every(
        (record) =>
          record.expectedOwnerId === member.ownerId &&
          record.origin === self.origin,
      ),
      "INVALID_MLS_GROUP_CANDIDATE",
    );
  const candidates = value.eligibleMembers.flatMap((m) => m.devices);
  insist(
    unique(candidates.map((r) => r.deviceId)) &&
      unique(candidates.map((r) => r.bindingPublicKey)) &&
      unique(candidates.map((r) => r.mlsPublicKey)) &&
      candidates.some((r) => same(r, self)),
    "INVALID_MLS_GROUP_CANDIDATES",
  );
  for (const record of candidates) {
    decodeBytes(record.bindingPublicKey, 65);
    decodeBytes(record.mlsPublicKey, 32);
  }
  insist(
    value.peerDevices.every((record) =>
      candidates.some((candidate) => same(candidate, record)),
    ),
    "INVALID_MLS_GROUP_DIRECTORY",
  );
  return candidates;
}
function validateRoster(
  value: GroupStatus,
  records: DeviceRecord[],
  self: DeviceRecord,
  capacityTier: NativeGroupCapacityTier | undefined,
) {
  const candidates = validateCandidates(value, self);
  insist(
    records.length >= 2 &&
      capacityForSelection(value.eligibleMembers.length, records.length) === capacityTier &&
      (!capacityTier || value.wide16Available) &&
      unique(records.map((r) => r.deviceId)) &&
      records.some((r) => same(r, self)) &&
      records.every((record) =>
        candidates.some((candidate) => same(candidate, record)),
      ),
    "MLS_DEVICE_ROSTER_CHANGED",
  );
  for (const member of value.eligibleMembers) {
    const count = records.filter(
      (r) => r.expectedOwnerId === member.ownerId,
    ).length;
    insist(count >= 1 && count <= 2, "MLS_GROUP_OWNER_NOT_EXACTLY_REPRESENTED");
  }
}
async function parseStatus(
  raw: unknown,
  device: DeviceHandle,
  conversationId: string,
  ledger: GroupGenerationLedger,
  cutover: CutoverLedger,
  requireNativeRequired = false,
  requireNativeRequiredLegacy = false,
) {
  const value = successorStatusSchema.parse(raw);
  if (!nativeGroupWide16Enabled()) {
    // Declining an advertised *optional* capability must not lock a valid
    // base generation. Actual wide groups remain unavailable in this build.
    insist(!value.capacityTier && value.eligibleMembers.length <= 4, "NATIVE_WIDE_GROUP_UNAVAILABLE");
    delete value.wide16Available;
  }
  insist(value.conversationId === conversationId && same(value.caller, device.identity));
  insist(
    (!requireNativeRequired || value.nativeRequired) &&
      (!requireNativeRequiredLegacy || value.nativeRequiredLegacy),
    "NATIVE_REQUIRED_TRANSPORT_MISMATCH",
  );
  validateCandidates(value, device.identity);
  if (value.asyncSetup || value.asyncSetupAvailable)
    insist(nativeGroupCutoverEnabled() && value.eligibleMembers.length === 2 &&
      !value.nativeRequired && !value.nativeRequiredLegacy && !value.capacityTier,
      "NATIVE_ASYNC_DM_SETUP_UNAVAILABLE");
  insist(
    value.plaintextWritesClosed === Boolean(value.nativeCutover || value.nativeRequired || value.nativeRequiredLegacy) &&
      Number(Boolean(value.nativeCutover)) + Number(value.nativeRequired) + Number(value.nativeRequiredLegacy) <= 1 &&
      Boolean(value.nativeRequiredLegacyArchive) === value.nativeRequiredLegacy &&
      (!value.legacyUploadDrainPending || Boolean(value.nativeRequiredLegacyArchive?.legacyUploadDrainUntil)),
    "NATIVE_CUTOVER_TRANSPORT_MISMATCH",
  );
  insist(
    !value.cutoverAvailable ||
      (value.state === "active" &&
        !value.plaintextWritesClosed &&
        !value.cutoverBlocked),
    "NATIVE_CUTOVER_AVAILABILITY_INVALID",
  );
  if (value.nativeRequiredLegacyArchive)
    insist(
      validNativeRequiredLegacyArchive(value.nativeRequiredLegacyArchive) &&
        validPolicyGeneration(value.nativeRequiredLegacyArchive, value.restartFrom, value.previous, value.state),
      "NATIVE_REQUIRED_PREDECESSOR_INVALID",
    );
  if (value.nativeRequired || value.nativeRequiredLegacy)
    insist(
      !value.cutoverAvailable &&
        !value.cutoverBlocked &&
        value.activationApprovals.length === 0 &&
        value.activationApprovedDeviceIds.length === 0,
      "NATIVE_REQUIRED_HISTORICAL_CUTOVER_INVALID",
    );
  let own: CutoverPayload | null = null;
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
        value.transitionReceipt,
    );
    validateRoster(value, value.roster, device.identity, value.capacityTier);
    const coordinator = value.roster.find(
      (record) => record.deviceId === value.coordinatorDeviceId,
    );
    insist(coordinator && value.requestApproval);
    const invited = value.roster
      .filter((r) => r.deviceId !== coordinator.deviceId)
      .map((r) => r.deviceId);
    insist(
      unique(value.publishedDeviceIds) &&
        value.publishedDeviceIds.every((id) => invited.includes(id)) &&
        unique(value.claimedDeviceIds) &&
        value.claimedDeviceIds.every((id) =>
          value.publishedDeviceIds.includes(id),
        ),
      "INVALID_MLS_PACKAGE_PROGRESS",
    );
    const scope: Scope = {
      ...value.restartFrom,
      protocol: 3,
      ownerId: coordinator.expectedOwnerId,
      deviceId: coordinator.deviceId,
      conversationId,
    };
    await checkPairHash(value, scope);
    await checkRequestApproval(value, scope, coordinator);
    own = await checkCutoverProofs(device, value, scope);
  } else
    insist(
      value.generation === null &&
        value.groupId === null &&
        value.rosterHash === null &&
        value.transitionReceipt === null &&
        value.capacityTier === undefined &&
        value.asyncSetup === undefined &&
        value.requestApproval === null &&
        value.roster.length === 0 &&
        value.coordinatorDeviceId === null &&
        value.approvals.length === 0 &&
        value.consentedDeviceIds.length === 0 &&
        value.confirmedDeviceIds.length === 0 &&
        value.activationApprovals.length === 0 &&
        value.activationApprovedDeviceIds.length === 0 &&
        value.publishedDeviceIds.length === 0 &&
        value.claimedDeviceIds.length === 0 &&
        !value.hasPackage,
    );
  await cutover.observe(
    value.nativeCutover,
    value.restartFrom,
    own,
    Date.now(),
    value.state === "active",
    value.nativeRequired,
    value.nativeRequiredLegacyArchive,
    ledger.head,
  );
  // If a click was persisted before platform closure, never retry it as the
  // first post-policy group. A deliberate new click binds the exact marker.
  await ledger.reconcileLegacyPolicy(nativeRequiredLegacyPolicy(value.nativeRequiredLegacyArchive));
  if (value.nativeRequiredLegacy)
    insist(
      storeClosedThreadTransport(device.identity.expectedOwnerId, conversationId, "native-policy-required") === "native-policy-required",
      "NATIVE_CUTOVER_QUARANTINED",
    );
  await ledger.observe(value);
  return value;
}
async function status(
  device: DeviceHandle,
  conversationId: string,
  ledger: GroupGenerationLedger,
  cutover: CutoverLedger,
  requireNativeRequired = false,
  requireNativeRequiredLegacy = false,
) {
  return parseStatus(
    await operation(device, conversationId, "status", {}),
    device,
    conversationId,
    ledger,
    cutover,
    requireNativeRequired,
    requireNativeRequiredLegacy,
  );
}
function scoped<T extends object>(scope: Scope, extra: T) {
  return {
    generation: scope.generation,
    groupId: scope.groupId,
    rosterHash: scope.rosterHash,
    ...extra,
  };
}
function mediaScope(scope: Scope) {
  insist(scope.protocol === 3, "NATIVE_MLS_MEDIA_UNAVAILABLE");
  return {
    protocol: 3 as const,
    conversationId: scope.conversationId,
    generation: scope.generation,
    groupId: scope.groupId,
    rosterHash: scope.rosterHash,
    epoch: 1 as const,
  };
}
function mediaDescriptor(raw: Uint8Array, id: string) {
  const parsed = readAuthenticatedNativeAttachment(raw);
  insist(
    parsed &&
      parsed.attachment.id === id &&
      parsed.attachment.size <= NATIVE_DM_MEDIA_MAX_BYTES,
    "NATIVE_MLS_MEDIA_DESCRIPTOR_MISMATCH",
  );
  return parsed;
}
function assertCurrent(value: GroupStatus, scope: Scope) {
  insist(
    value.generation === scope.generation &&
      value.groupId === scope.groupId &&
      value.rosterHash === scope.rosterHash,
    "NATIVE_GENERATION_CHANGED_DURING_OPERATION",
  );
}
function group(device: DeviceHandle, value: GroupStatus) {
  insist(
    value.generation &&
      value.rosterHash &&
      value.groupId &&
      value.coordinatorDeviceId,
    "INVALID_MLS_GROUP",
  );
  validateRoster(value, value.roster, device.identity, value.capacityTier);
  const local = value.roster.find(
    (r) => r.deviceId === device.identity.deviceId,
  )!;
  const peers = ordered(
    value.roster.filter((r) => r.deviceId !== local.deviceId),
  );
  const scope: Scope = {
    protocol: 3,
    ownerId: local.expectedOwnerId,
    deviceId: local.deviceId,
    conversationId: value.conversationId,
    generation: value.generation,
    groupId: value.groupId,
    rosterHash: value.rosterHash,
  };
  return {
    local,
    peers,
    scope,
    coordinator: value.coordinatorDeviceId,
    initiator: value.coordinatorDeviceId === local.deviceId,
  };
}
async function pinRoster(
  device: DeviceHandle,
  peers: DeviceRecord[],
  fingerprints: Record<string, string>,
  firstUseDeviceIds?: string[],
) {
  await verifyRosterFingerprints(device, peers, fingerprints, peerFingerprint, nativeProductionDmEnabled(), firstUseDeviceIds);
}
async function checkPairHash(value: GroupStatus, scope: Scope) {
  const rows = ordered(value.roster).map((record) =>
    idFields.map((field) => record[field]),
  );
  const predecessor = value.previous;
  const actual = await digest(
    JSON.stringify([
      "incommon:native-mls-dm-roster:v3",
      scope.conversationId,
      scope.generation,
      scope.groupId,
      predecessor
        ? [predecessor.generation, predecessor.groupId, predecessor.rosterHash]
        : null,
      value.coordinatorDeviceId,
      rows,
    ]),
  );
  insist(actual === scope.rosterHash, "MLS_ROSTER_DIGEST_MISMATCH");
}
/** Verify the exact operation transcript retained by the relay. The selected
 * device record is only a candidate until its fingerprint was compared over
 * an independent channel; these signatures cannot replace peer verification. */
async function verifyOperationProof(
  approval:
    | z.infer<typeof approvalSchema>
    | z.infer<typeof requestApprovalSchema>
    | z.infer<typeof activationApprovalSchema>,
  record: DeviceRecord,
  scope: Scope,
) {
  const domain = "incommon:native-mls-operation:v3";
  const raw = z
    .tuple([
      z.literal(domain),
      z.enum(["request", "consent", "confirm", "approveCutover"]),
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
  value: GroupStatus,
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
      selectedDeviceIds: selectedIdsSchema,
      receipt: z.string().uuid(),
      previous: headSchema.nullable(),
      nativeRequiredLegacyPolicy: requiredLegacyPolicySchema.optional(),
      capacityTier: z.literal("wide16").optional(),
      asyncSetup: z.literal("async-v1").optional(),
    })
    .parse(
      await verifyOperationProof(value.requestApproval, coordinator, scope),
    );
  insist(
    payload.receipt === value.transitionReceipt &&
      payload.capacityTier === value.capacityTier &&
      payload.asyncSetup === value.asyncSetup &&
      sameNativeRequiredLegacyPolicy(
        payload.nativeRequiredLegacyPolicy ?? null,
        nativeRequiredLegacyPolicy(value.nativeRequiredLegacyArchive),
      ) &&
      sameGeneration(payload.previous, value.previous) &&
      exactSet(
        payload.selectedDeviceIds,
        value.roster.map((r) => r.deviceId),
      ) &&
      payload.selectedDeviceIds.every(
        (id, index) =>
          index === 0 || payload.selectedDeviceIds[index - 1]! < id,
      ),
    "SIGNED_REQUEST_BINDS_A_DIFFERENT_TRANSITION",
  );
}
async function checkApproval(
  approval: z.infer<typeof approvalSchema>,
  record: DeviceRecord,
  scope: Scope,
) {
  const payloadShape = {
    generation: z.number(),
    groupId: z.literal(scope.groupId),
    rosterHash: z.literal(scope.rosterHash),
  };
  const parsed = await verifyOperationProof(approval, record, scope);
  if (approval.action === "consent") {
    const payload = z.strictObject(payloadShape).parse(parsed);
    insist(
      payload.generation === scope.generation,
      "SIGNED_APPROVAL_BINDS_A_DIFFERENT_ROSTER",
    );
    return null;
  }
  const payload = z
    .strictObject({
      ...payloadShape,
      epoch: z.literal(1),
      groupStateTag: stateTagSchema,
    })
    .parse(parsed);
  insist(
    payload.generation === scope.generation,
    "SIGNED_APPROVAL_BINDS_A_DIFFERENT_ROSTER",
  );
  return payload.groupStateTag;
}
async function checkApprovals(
  device: DeviceHandle,
  value: GroupStatus,
  scope: Scope,
  requireConfirmed = false,
  expectedStateTag?: string,
) {
  await checkPairHash(value, scope);
  const seen = new Set<string>();
  const confirmedTags = new Set<string>();
  const rosterIds = value.roster.map((r) => r.deviceId);
  insist(
    unique(value.consentedDeviceIds) &&
      value.consentedDeviceIds.every((id) => rosterIds.includes(id)) &&
      unique(value.confirmedDeviceIds) &&
      value.confirmedDeviceIds.every((id) =>
        value.consentedDeviceIds.includes(id),
      ),
  );
  for (const entry of value.approvals) {
    const record = value.roster.find((r) => r.deviceId === entry.deviceId);
    insist(record && !seen.has(entry.deviceId + entry.action));
    if (record.deviceId !== device.identity.deviceId)
      await device.assertPinned(record);
    const tag = await checkApproval(entry, record, scope);
    if (tag !== null) confirmedTags.add(tag);
    seen.add(entry.deviceId + entry.action);
  }
  insist(
    confirmedTags.size <= 1 &&
      (expectedStateTag === undefined ||
        [...confirmedTags].every((tag) => tag === expectedStateTag)),
    "MLS_GROUP_STATE_CONFIRMATION_MISMATCH",
  );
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
  if (requireConfirmed)
    insist(confirmedTags.size === 1, "MLS_GROUP_STATE_CONFIRMATION_MISSING");
  return value.roster.every((record) => seen.has(record.deviceId + "consent"));
}
/** Closure proofs are separate from consent/readiness. Only exact current
 * selected-device signatures count; when this is the finalized first group,
 * unanimous approvals must still be visible and bind its actual MLS state. */
async function checkCutoverProofs(
  device: DeviceHandle,
  value: GroupStatus,
  scope: Scope,
  expectedTag?: string,
): Promise<CutoverPayload | null> {
  const rosterIds = value.roster.map((record) => record.deviceId),
    ids = value.activationApprovedDeviceIds;
  insist(
    exactSet(
      ids,
      value.activationApprovals.map((proof) => proof.deviceId),
    ) && ids.every((id) => rosterIds.includes(id)),
    "NATIVE_CUTOVER_APPROVAL_ROSTER_INVALID",
  );
  const finalized = Boolean(
    value.nativeCutover && sameGeneration(value.nativeCutover, scope),
  );
  if (value.state !== "active" || (value.nativeCutover && !finalized))
    insist(ids.length === 0, "NATIVE_CUTOVER_APPROVAL_WRONG_GENERATION");
  if (finalized && value.state === "active")
    insist(exactSet(ids, rosterIds), "NATIVE_CUTOVER_APPROVALS_MISSING");
  let own: CutoverPayload | null = null;
  const tags = new Set<string>(),
    receipts = new Set<string>();
  for (const proof of value.activationApprovals) {
    const record = value.roster.find(
      (record) => record.deviceId === proof.deviceId,
    );
    insist(record, "NATIVE_CUTOVER_APPROVAL_ROSTER_INVALID");
    if (
      expectedTag !== undefined &&
      record.deviceId !== device.identity.deviceId
    )
      await device.assertPinned(record);
    const payload = cutoverPayloadSchema.parse(
      await verifyOperationProof(proof, record, scope),
    );
    insist(
      sameGeneration(payload, scope) && !receipts.has(payload.receipt) &&
        (payload.approvalWindow === undefined || value.asyncSetup === "async-v1"),
      "NATIVE_CUTOVER_APPROVAL_SCOPE_INVALID",
    );
    tags.add(payload.groupStateTag);
    receipts.add(payload.receipt);
    if (record.deviceId === device.identity.deviceId) own = payload;
  }
  insist(
    tags.size <= 1 &&
      (expectedTag === undefined ||
        [...tags].every((tag) => tag === expectedTag)),
    "NATIVE_CUTOVER_GROUP_STATE_MISMATCH",
  );
  return own;
}
async function verifiedRoster(
  device: DeviceHandle,
  id: Wire.ConversationId,
  peers: DeviceRecord[],
  expectedEpoch: number,
  ctx?: Wire.CoreCryptoContext,
) {
  const engine = ctx ?? device.engine;
  insist(
    (await engine.conversationExists(id)) &&
      Number(await engine.conversationEpoch(id)) === expectedEpoch,
    "NATIVE_MLS_EPOCH_UNAVAILABLE",
  );
  // The parsed status and independently verified request already agree on
  // this exact roster. V1/V2 callers of assertRoster never opt into wide16.
  const tier = capacityForSelection(new Set([device.identity.expectedOwnerId, ...peers.map(p => p.expectedOwnerId)]).size, peers.length + 1);
  insist(!tier || nativeGroupWide16Enabled());
  if (ctx) await device.assertRoster(ctx, id, peers, tier);
  else
    await device.engine.transaction((inner) =>
      device.assertRoster(inner, id, peers, tier),
    );
}
/** Key confirmation over the maintained SDK's RFC 9420 §8.5 MLS exporter.
 * Only a scoped HMAC tag is shared. The exported secret is never transmitted,
 * persisted, used as an application encryption key, or returned to the UI.
 * Different actual group states/epochs must not produce unanimous readiness.
 */
async function groupStateTag(
  device: DeviceHandle,
  id: Wire.ConversationId,
  scope: Scope,
  peers: DeviceRecord[],
) {
  return device.engine.transaction(async (ctx) => {
    await verifiedRoster(device, id, peers, 1, ctx);
    const exported = await ctx.exportSecretKey(id, 32);
    let raw: Uint8Array | undefined;
    let keyBytes: Uint8Array<ArrayBuffer> | undefined;
    try {
      raw = await exported.copyBytes();
      insist(raw.length === 32, "MLS_EXPORTER_SECRET_INVALID");
      keyBytes = Uint8Array.from(raw);
      const key = await crypto.subtle.importKey(
        "raw",
        keyBytes,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const binding = encode.encode(
        JSON.stringify([
          "incommon:native-mls-group-state-confirmation:v3",
          scope.conversationId,
          scope.generation,
          scope.groupId,
          scope.rosterHash,
          1,
        ]),
      );
      return base64url(
        new Uint8Array(await crypto.subtle.sign("HMAC", key, binding)),
      );
    } finally {
      raw?.fill(0);
      keyBytes?.fill(0);
      exported.uniffiDestroy();
    }
  });
}
async function flush(
  device: DeviceHandle,
  journal: DurableDmJournal,
  scope: Scope,
  id: Wire.ConversationId,
  peers: DeviceRecord[],
  asyncSetup?: "async-v1",
) {
  const pending = journal.pendingOutbox;
  if (!pending) return;
  insist(journal.phase === "outbox");
  const parsed = z
    .object({
      generation: z.number(),
      bytes: b64,
      attachmentIds: z.array(z.string()).length(1).optional(),
      packageExpiresAt: z.string().refine(canonicalPolicyTime).optional(),
    })
    .passthrough()
    .parse(JSON.parse(pending.payload));
  insist(parsed.generation === scope.generation);
  if (pending.action === "publishPackage")
    insist((parsed.packageExpiresAt !== undefined) === (asyncSetup === "async-v1"),
      "NATIVE_ASYNC_PACKAGE_SCOPE_INVALID");
  else insist(parsed.packageExpiresAt === undefined);
  if (pending.action !== "publishPackage")
    await verifiedRoster(device, id, peers, 1);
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
    ...(parsed.attachmentIds ? { attachmentIds: parsed.attachmentIds } : {}),
  });
}
async function receive(
  device: DeviceHandle,
  journal: DurableDmJournal,
  scope: Scope,
  id: Wire.ConversationId,
  peers: DeviceRecord[],
  coordinator: string,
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
      const sender = peers.find((r) => r.deviceId === event.deviceId);
      insist(sender, "UNEXPECTED_ENVELOPE_SENDER");
      await journal.begin("receive", event.receipt);
      if (event.kind === "commit") {
        insist(
          !initiator &&
            event.deviceId === coordinator &&
            event.seq === 1 &&
            event.welcome &&
            !event.attachmentIds &&
            !(await device.engine.conversationExists(id)),
          "UNEXPECTED_MLS_COMMIT",
        );
        const welcome = await Wire.Welcome.create(decodeBytes(event.welcome));
        await device.engine.transaction(async (ctx) => {
          const joined = await ctx.processWelcomeMessage(welcome);
          insist(await joined.equals(id), "UNEXPECTED_MLS_GROUP");
          await verifiedRoster(device, id, peers, 1, ctx);
        });
        await journal.received(event.seq, event.receipt);
      } else {
        insist(
          applicationReady && event.seq > 1 && event.welcome === null,
          "APPLICATION_RECEIVED_BEFORE_VERIFIED_READINESS",
        );
        const cached = await device.engine.transaction(async (ctx) => {
          await verifiedRoster(device, id, peers, 1, ctx);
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
            sender,
          );
          const plaintext = decrypted.inner.plaintext;
          try {
            if (event.attachmentIds) {
              const attachmentId = event.attachmentIds[0]!;
              mediaDescriptor(plaintext, attachmentId);
              return await journal.protect(
                decode.decode(plaintext),
                event.receipt,
                sender.deviceId,
                attachmentId,
              );
            }
            const text = messageSchema.parse(
              JSON.parse(decode.decode(plaintext)),
            ).text;
            return await journal.protect(text, event.receipt, sender.deviceId);
          } finally {
            plaintext.fill(0);
          }
        });
        await journal.received(event.seq, event.receipt, cached);
      }
    } catch (error) {
      await journal.quarantine();
      throw error;
    }
  }
}
export async function nativeGroup(
  ownerId: string,
  conversationId: string,
  action: NativeGroupAction,
): Promise<NativeGroupSnapshot> {
  identifier.parse(ownerId);
  identifier.parse(conversationId);
  localApi();
  const observedTransport = readStoredThreadTransport(ownerId, conversationId);
  insist(observedTransport !== "closed-conflict", "NATIVE_CUTOVER_QUARANTINED");
  const requireLegacyPolicy = action.requireNativeRequiredLegacy === true ||
    observedTransport === "native-policy-required";
  insist(
    nativeGroupEnabled() &&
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
  const historyLimit = action.historyLimit ?? NATIVE_HISTORY_PAGE;
  insist(
    Number.isSafeInteger(historyLimit) && historyLimit >= 1 && historyLimit <= NATIVE_HISTORY_MAX,
    "NATIVE_HISTORY_WINDOW_INVALID",
  );
  const use = async (device: DeviceHandle, initialStatus?: unknown): Promise<NativeGroupSnapshot> => {
      const store = await openBrowserJournalStore();
      try {
        const localDeviceId = device.identity.deviceId;
        let predecessor: GenerationHead | null = null,
          predecessorPrevious: GenerationHead | null = null;
        const existing = await store.loadGroupGeneration(
          groupGenerationLedgerKey(ownerId, localDeviceId, conversationId),
        );
        if (!existing) {
          const legacy = await store.legacyHead(
            ownerId,
            localDeviceId,
            conversationId,
          );
          const v2 = await store.loadGeneration(
            generationLedgerKey(ownerId, localDeviceId, conversationId),
          );
          const hasV2Journal = await store.hasV2Journal(
            ownerId,
            localDeviceId,
            conversationId,
          );
          if (v2 || hasV2Journal) {
            // Validate prior watermark using its original protocol. An ambiguous
            // pending predecessor request cannot be adopted or replayed by V3.
            const previousLedger = await GenerationLedger.open(
              store,
              ownerId,
              localDeviceId,
              conversationId,
              legacy,
              hasV2Journal,
            );
            insist(
              !previousLedger.pending,
              "NATIVE_PREDECESSOR_TRANSITION_PENDING",
            );
            predecessor = previousLedger.head;
            predecessorPrevious = v2?.previous ?? null;
          } else predecessor = legacy;
        }
        const ledger = await GroupGenerationLedger.open(
          store,
          ownerId,
          localDeviceId,
          conversationId,
          predecessor,
          predecessorPrevious,
          await store.hasV3Journal(ownerId, localDeviceId, conversationId),
        );
        const cutover = await CutoverLedger.open(
          store,
          ownerId,
          localDeviceId,
          conversationId,
        );
        let value = initialStatus === undefined
          ? await status(device, conversationId, ledger, cutover, action.requireNativeRequired, requireLegacyPolicy)
          : await parseStatus(initialStatus, device, conversationId, ledger, cutover, action.requireNativeRequired, requireLegacyPolicy);
        const refreshStatus = async (scope?: Scope) => {
          const next = await status(device, conversationId, ledger, cutover, action.requireNativeRequired, requireLegacyPolicy);
          if (scope) assertCurrent(next, scope);
          return next;
        };
        let recoveredPending = false;
        let cutoverNeedsStepUp = false;
        let requestNeedsStepUp = false;
        const contentAction =
          action.kind === "send" ||
          action.kind === "history" ||
          action.kind === "sendAttachment" ||
          action.kind === "downloadAttachment";
        if (
          action.kind === "sendAttachment" ||
          action.kind === "downloadAttachment"
        )
          insist(
            nativeGroupMediaStatusAllowed(value) && !action.signal?.aborted,
            "NATIVE_MLS_MEDIA_UNAVAILABLE",
          );
        async function snapshot(
          locallyVerified = false,
          messages: NativeGroupSnapshot["messages"] = [],
          canSend = false,
          locallyBlocked = false,
          hasEarlierMessages = false,
        ): Promise<NativeGroupSnapshot> {
          localApi();
          insist(
            !canSend ||
              (!ledger.blocked && !ledger.pending && !cutover.blocked),
          );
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
          const restartCandidates = await Promise.all(
            value.eligibleMembers
              .flatMap((m) => m.devices)
              .filter((record) => record.deviceId !== device.identity.deviceId)
              .map(async (record) => ({
                record,
                fingerprint: await peerFingerprint(record),
              })),
          );
          const pinSummary = nativeProductionDmEnabled()
            ? await device.inspectRosterPins([...peers, ...restartCandidates].map(item => item.record)) : noRosterPins();
          const fingerprint = await peerFingerprint(device.identity);
          localApi();
          return {
            self: device.identity,
            fingerprint,
            status: value,
            peers,
            restartCandidates,
            ...pinSummary,
            restartAvailable: true,
            restartAllowed: Boolean(
              !ledger.blocked &&
              (ledger.head?.generation ?? 0) < MAX_NATIVE_DM_GENERATIONS,
            ),
            transitionPending: Boolean(ledger?.pending && !ledger.blocked),
            transitionBlocked: Boolean(ledger?.blocked),
            locallyBlocked: locallyBlocked || Boolean(ledger?.blocked),
            messages,
            hasEarlierMessages,
            locallyVerified,
            canSend,
            recoveredPending,
            cutoverPending: Boolean(cutover.pending),
            cutoverExpired: cutover.expired,
            cutoverNeedsStepUp,
            requestNeedsStepUp,
          };
        }
        // Old UI actions made before closure cannot be repurposed as policy
        // actions, even if the server materialized the marker during the click.
        if (action.kind === "request" || action.kind === "consent" || contentAction) {
          insist(
            sameNativeRequiredLegacyPolicy(
              action.expectedNativeRequiredLegacyPolicy ?? null,
              nativeRequiredLegacyPolicy(value.nativeRequiredLegacyArchive),
            ),
            "NATIVE_REQUIRED_POLICY_CHANGED_DURING_OPERATION",
          );
        }
        if (ledger?.pending) {
          if (action.kind === "poll") return snapshot();
          // Retry only on explicit Refresh, with the exact persisted prior intent.
          insist(
            action.kind === "refresh",
            "NATIVE_GENERATION_REQUEST_PENDING",
          );
          const pending = ledger.pending;
          // A recovered intent must not become a new authorization after
          // capacity or membership changed while the device was offline.
          const records = validateCandidates(value, device.identity).filter(
            record => pending.selectedDeviceIds.includes(record.deviceId),
          );
          insist(records.length === pending.selectedDeviceIds.length);
          validateRoster(value, records, device.identity, pending.capacityTier);
          // Saved intents contain device IDs, not key bytes. Revalidate exact
          // local pins for the current directory material before replay.
          await Promise.all(records.filter(record => record.deviceId !== localDeviceId).map(record => device.assertPinned(record)));
          try {
            value = await parseStatus(
              await operation(device, conversationId, "request", pending),
              device,
              conversationId,
              ledger,
              cutover,
              action.requireNativeRequired,
              requireLegacyPolicy,
            );
            insist(
              value.transitionReceipt === pending.receipt && !ledger.pending,
              "NATIVE_GENERATION_REQUEST_NOT_ACKNOWLEDGED",
            );
            return snapshot();
          } catch (error) {
            if (error instanceof Error && error.message === "NATIVE_ACCOUNT_RECOVERY_REQUIRED") throw error;
            requestNeedsStepUp = error instanceof Error && error.message === "NATIVE_CUTOVER_STEP_UP_REQUIRED";
            return snapshot(false, [], false, true);
          }
        }
        if (
          action.kind === "request" ||
          action.kind === "consent" ||
          action.kind === "approveCutover" ||
          contentAction
        ) {
          insist(
            action.expectedHead !== undefined &&
              sameGeneration(action.expectedHead, ledger.head),
            "NATIVE_GENERATION_CHANGED_DURING_OPERATION",
          );
        }
        if (action.kind === "request") {
          insist(!cutover.pending, "NATIVE_CUTOVER_REQUEST_PENDING");
          const selected = selectedIdsSchema
            .parse(action.selectedDeviceIds)
            .slice()
            .sort();
          insist(unique(selected), "DUPLICATE_MLS_GROUP_DEVICE");
          const candidates = validateCandidates(value, device.identity);
          const selectedRecords = candidates.filter((record) =>
            selected.includes(record.deviceId),
          );
          insist(selectedRecords.length === selected.length);
          validateRoster(value, selectedRecords, device.identity, action.capacityTier);
          await pinRoster(
            device,
            selectedRecords.filter(
              (r) => r.deviceId !== device.identity.deviceId,
            ),
            action.fingerprints,
            action.firstUseDeviceIds,
          );
          const pending = await ledger.begin(
            selected,
            action.expectedHead,
            crypto.randomUUID(),
            action.expectedNativeRequiredLegacyPolicy,
            action.capacityTier,
            value.asyncSetupAvailable ? "async-v1" : undefined,
          );
          try {
            value = await parseStatus(
              await operation(device, conversationId, "request", pending),
              device,
              conversationId,
              ledger,
              cutover,
              action.requireNativeRequired,
              requireLegacyPolicy,
            );
            insist(
              value.transitionReceipt === pending.receipt && !ledger.pending,
              "NATIVE_GENERATION_REQUEST_NOT_ACKNOWLEDGED",
            );
          } catch (error) {
            if (error instanceof Error && error.message === "NATIVE_ACCOUNT_RECOVERY_REQUIRED") throw error;
            requestNeedsStepUp = error instanceof Error && error.message === "NATIVE_CUTOVER_STEP_UP_REQUIRED";
            return snapshot(false, [], false, true);
          }
          return snapshot();
        }
        if (contentAction || action.kind === "approveCutover")
          insist(value.state === "active", "ENCRYPTED_DM_NOT_ACTIVE");
        // Once its selected device has signed consent, a recipient may
        // publish its prekey; all consent is still needed for claiming it,
        // committing, joining or sending. A foreground poll progresses only
        // the exact async setup generation. The
        // cryptographic request, peer pins and all consent signatures are
        // independently checked below. A poll can never approve a roster,
        // authorize closure, submit application content, or replay an
        // ambiguous local outbox. Older generations remain read-only here.
        if (action.kind === "poll" && value.state !== "active" &&
            !(value.asyncSetup === "async-v1" &&
              (value.state === "pending" || value.state === "quarantined") &&
              (value.roster.every(record => value.consentedDeviceIds.includes(record.deviceId)) ||
                (value.state === "pending" && value.coordinatorDeviceId !== device.identity.deviceId &&
                  value.consentedDeviceIds.includes(device.identity.deviceId) &&
                  !value.publishedDeviceIds.includes(device.identity.deviceId)))))
          return snapshot();
        if (value.state === "unrequested" || value.state === "invalidated")
          return snapshot();
        try {
          const { scope, peers, coordinator, initiator } = group(device, value);
          await checkPairHash(value, scope);
          if (action.kind === "consent") {
            insist(value.state === "pending");
            await pinRoster(device, peers, action.fingerprints, action.firstUseDeviceIds);
            await operation(
              device,
              conversationId,
              "consent",
              scoped(scope, { rosterHash: scope.rosterHash }),
            );
            value = await refreshStatus(scope);
            if (value.asyncSetup !== "async-v1") return snapshot(true);
          }
          try {
            await Promise.all(peers.map((peer) => device.assertPinned(peer)));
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
          const canPublishOwnPackage = value.asyncSetup === "async-v1" &&
            value.state === "pending" && !initiator &&
            value.consentedDeviceIds.includes(device.identity.deviceId);
          if (!consented && !canPublishOwnPackage) {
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
          async function verifyLocalReadiness(
            current: GroupStatus,
            requireConfirmed: boolean,
          ) {
            try {
              const tag = await groupStateTag(device, gid, scope, peers);
              insist(
                await checkApprovals(
                  device,
                  current,
                  scope,
                  requireConfirmed,
                  tag,
                ),
              );
              await checkCutoverProofs(device, current, scope, tag);
              return tag;
            } catch (error) {
              await journal.quarantine();
              throw error;
            }
          }
          if (journal.phase === "outbox") {
            if (!consented) insist(journal.pendingOutbox?.action === "publishPackage", "NATIVE_ASYNC_PACKAGE_SCOPE_INVALID");
            if (action.kind === "poll") return snapshot(false, [], false, true);
            insist(action.kind !== "history", "NATIVE_HISTORY_PENDING_MESSAGE");
            insist(
              action.kind !== "approveCutover",
              "NATIVE_CUTOVER_PENDING_MESSAGE",
            );
            recoveredPending = journal.pendingOutbox?.action === "send";
            if (recoveredPending) {
              insist(value.state === "active");
              await verifyLocalReadiness(value, true);
            }
            await flush(device, journal, scope, gid, peers, value.asyncSetup);
            value = await refreshStatus(scope);
          }
          if (value.state === "pending") {
            if (
              !initiator &&
              !value.publishedDeviceIds.includes(device.identity.deviceId)
            ) {
              const receipt = await journal.begin("publishPackage");
              try {
                const packageExpiresAt = value.asyncSetup === "async-v1"
                  ? new Date(Date.now() + (24 * 60 - 10) * 60_000).toISOString()
                  : undefined;
                const kp = await device.signKeyPackage(scope, value.asyncSetup);
                await journal.ready(
                  "publishPackage",
                  JSON.stringify(scoped(scope, { ...kp, ...(packageExpiresAt ? { packageExpiresAt } : {}) })),
                  receipt,
                );
              } catch (error) {
                await journal.quarantine();
                throw error;
              }
              await flush(device, journal, scope, gid, peers, value.asyncSetup);
              value = await refreshStatus(scope);
            } else if (initiator && value.hasPackage && consented) {
              const signed = packageSchema.parse(
                await operation(
                  device,
                  conversationId,
                  "claimPackages",
                  scoped(scope, {}),
                ),
              );
              insist(
                signed.packages.length === peers.length &&
                  signed.packages.every(
                    (entry, i) => entry.deviceId === peers[i]?.deviceId,
                  ),
                "MLS_KEYPACKAGE_ROSTER_MISMATCH",
              );
              const packages = await device.verifiedPackages(
                signed.packages.map((entry, i) => ({
                  peer: peers[i]!,
                  signed: { bytes: entry.bytes, signature: entry.signature },
                })),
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
                  await verifiedRoster(device, gid, peers, 1, ctx);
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
              await flush(device, journal, scope, gid, peers, value.asyncSetup);
              value = await refreshStatus(scope);
            }
          }
          if (value.state === "quarantined" || value.state === "active") {
            const current = group(device, value);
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
            // Only verified peers with the same actual MLS state can expose
            // application content. A quarantined invite processes Welcome only.
            if (value.state === "active")
              await verifyLocalReadiness(value, true);
            await receive(
              device,
              journal,
              scope,
              gid,
              peers,
              coordinator,
              initiator,
              value.state === "active",
            );
            if (journal.cursor >= 1) {
              const confirmation = await verifyLocalReadiness(
                value,
                value.state === "active",
              );
              if (
                value.state === "quarantined" &&
                !value.confirmedDeviceIds.includes(device.identity.deviceId)
              ) {
                await operation(
                  device,
                  conversationId,
                  "confirm",
                  scoped(scope, {
                    rosterHash: scope.rosterHash,
                    epoch: 1,
                    groupStateTag: confirmation,
                  }),
                );
                value = await refreshStatus(scope);
              }
            }
          }
          if (value.state === "active") {
            const current = group(device, value);
            insist(
              current.scope.rosterHash === scope.rosterHash &&
                current.scope.groupId === scope.groupId,
            );
            const actualTag = await verifyLocalReadiness(value, true);
            insist(journal.cursor >= 1);
            // Deliberate closure is never a side effect of setup, polling or
            // sending. A manual Refresh may retry the exact pending receipt.
            if (
              action.kind === "approveCutover" ||
              (action.kind === "refresh" &&
                cutover.pending &&
                nativeGroupCutoverEnabled() &&
                value.cutoverAvailable)
            ) {
              let pending = cutover.pending;
              if (action.kind === "approveCutover") {
                insist(
                  nativeGroupCutoverEnabled() &&
                    action.acknowledged === true &&
                    value.cutoverAvailable &&
                    !value.nativeCutover &&
                    !value.nativeRequired &&
                    !value.nativeRequiredLegacy &&
                    !value.plaintextWritesClosed &&
                    !pending &&
                    !value.activationApprovedDeviceIds.includes(
                      device.identity.deviceId,
                    ) &&
                    journal.phase === "idle",
                  "NATIVE_CUTOVER_APPROVAL_NOT_CURRENT",
                );
                pending = await cutover.begin(
                  {
                    generation: scope.generation,
                    groupId: scope.groupId,
                    rosterHash: scope.rosterHash,
                  },
                  actualTag,
                  crypto.randomUUID(),
                  Date.now(),
                  value.asyncSetup === "async-v1" ? "24h" : undefined,
                );
              }
              insist(
                pending &&
                  sameGeneration(pending, scope) &&
                  pending.groupStateTag === actualTag,
                "NATIVE_CUTOVER_APPROVAL_SCOPE_INVALID",
              );
              let acknowledgment: unknown;
              try {
                acknowledgment = await operation(
                  device,
                  conversationId,
                  "approveCutover",
                  pending,
                );
              } catch (error) {
                if (error instanceof Error && error.message === "NATIVE_ACCOUNT_RECOVERY_REQUIRED") throw error;
                if (
                  error instanceof Error &&
                  error.message === "NATIVE_CUTOVER_STEP_UP_REQUIRED"
                )
                  cutoverNeedsStepUp = true;
                if (
                  error instanceof Error &&
                  error.message === "NATIVE_CUTOVER_APPROVAL_EXPIRED"
                ) {
                  // Recheck the retained signed proof before discarding an
                  // expired/session-stale intent. Never make a new receipt here.
                  value = await refreshStatus(scope);
                  if (cutover.pending?.receipt === pending.receipt)
                    await cutover.expire(pending.receipt);
                }
              }
              // A network ambiguity can keep the exact local receipt. A
              // malformed or forged successful response must fail closed.
              if (acknowledgment !== undefined) {
                value = await parseStatus(
                  acknowledgment,
                  device,
                  conversationId,
                  ledger,
                  cutover,
                  action.requireNativeRequired,
                  requireLegacyPolicy,
                );
                assertCurrent(value, scope);
                insist(
                  !cutover.pending,
                  "NATIVE_CUTOVER_APPROVAL_NOT_ACKNOWLEDGED",
                );
                await verifyLocalReadiness(value, true);
              }
              recoveredPending = false;
            }
            if (
              (action.kind === "send" || action.kind === "sendAttachment") &&
              !recoveredPending
            ) {
              let plaintext: Uint8Array<ArrayBuffer>,
                cacheText: string,
                attachmentId: string | undefined;
              if (action.kind === "sendAttachment") {
                insist(
                  nativeGroupMediaStatusAllowed(value) &&
                    action.file.size > 0 &&
                    action.file.size <= NATIVE_DM_MEDIA_MAX_BYTES &&
                    !action.signal?.aborted,
                  "NATIVE_MLS_MEDIA_UNAVAILABLE",
                );
                plaintext = await uploadNativeAttachment(
                  action.file,
                  nativeDmMediaPort({
                    device,
                    scope: mediaScope(scope),
                    apiOrigin: localApi,
                  }),
                  action.signal,
                );
                try {
                  const parsed = readAuthenticatedNativeAttachment(plaintext);
                  insist(
                    parsed &&
                      parsed.attachment.size <= NATIVE_DM_MEDIA_MAX_BYTES,
                  );
                  attachmentId = parsed.attachment.id;
                  cacheText = decode.decode(plaintext);
                  // Revalidate ALL group state tags/selected leaves after storage.
                  value = await refreshStatus(scope);
                  insist(value.state === "active" && nativeGroupMediaStatusAllowed(value) && !action.signal?.aborted);
                  await verifyLocalReadiness(value, true);
                } catch (error) {
                  plaintext.fill(0);
                  throw error;
                }
              } else {
                const content = messageSchema.parse({
                  v: 1,
                  type: "text",
                  text: action.text.trim(),
                });
                cacheText = content.text;
                plaintext = encode.encode(JSON.stringify(content));
              }
              try {
                const receipt = await journal.begin("send");
                try {
                  const encrypted = await device.engine.transaction(
                    async (ctx) => {
                      await verifiedRoster(device, gid, peers, 1, ctx);
                      return ctx.encryptMessage(gid, plaintext);
                    },
                  );
                  const cached = await journal.protect(
                    cacheText,
                    receipt,
                    device.identity.deviceId,
                    attachmentId,
                  );
                  await journal.ready(
                    "send",
                    JSON.stringify(
                      scoped(scope, {
                        receipt,
                        bytes: base64url(encrypted),
                        ...(attachmentId
                          ? { attachmentIds: [attachmentId] }
                          : {}),
                      }),
                    ),
                    receipt,
                    cached,
                  );
                } catch (error) {
                  await journal.quarantine();
                  throw error;
                }
                await flush(device, journal, scope, gid, peers, value.asyncSetup);
                value = await refreshStatus(scope);
                insist(value.state === "active");
                await verifyLocalReadiness(value, true);
              } finally {
                plaintext.fill(0);
              }
            }
            // Decrypt the requested, retained window only. Download resolves
            // an exact currently authorized local record, independent of the window.
            const records = await journal.messageRecords({ limit: historyLimit });
            const messages: NativeGroupSnapshot["messages"] = records.map(
              (entry) => {
                if (!entry.attachmentId)
                  return {
                    seq: entry.seq,
                    deviceId: entry.deviceId,
                    text: entry.text,
                  };
                const raw = encode.encode(entry.text);
                try {
                  const parsed = mediaDescriptor(
                    raw,
                    entry.attachmentId,
                  ).attachment;
                  return {
                    seq: entry.seq,
                    deviceId: entry.deviceId,
                    text: parsed.name,
                    attachment: { name: parsed.name, size: parsed.size },
                  };
                } finally {
                  raw.fill(0);
                }
              },
            );
            let download: NativeGroupSnapshot["download"];
            if (action.kind === "downloadAttachment") {
              insist(
                nativeGroupMediaStatusAllowed(value) &&
                  !action.signal?.aborted &&
                  Number.isSafeInteger(action.seq) &&
                  !recoveredPending,
                "NATIVE_MLS_MEDIA_UNAVAILABLE",
              );
              const [entry] = await journal.messageRecords({ limit: 1, seq: action.seq });
              insist(entry?.attachmentId, "NATIVE_MLS_MEDIA_UNAVAILABLE");
              const raw = encode.encode(entry.text);
              try {
                mediaDescriptor(raw, entry.attachmentId);
                download = await downloadNativeAttachment(
                  raw,
                  nativeDmMediaPort({
                    device,
                    scope: mediaScope(scope),
                    apiOrigin: localApi,
                    delivery: {
                      id: entry.attachmentId,
                      receipt: entry.receipt,
                      seq: entry.seq,
                    },
                  }),
                  action.signal,
                );
              } finally {
                raw.fill(0);
              }
              insist(!action.signal?.aborted);
            }
            {
              value = await refreshStatus(scope);
              insist(value.state === "active");
              await verifyLocalReadiness(value, true);
              if (download) insist(nativeGroupMediaStatusAllowed(value) && action.kind === "downloadAttachment" &&
                !action.signal?.aborted, "NATIVE_MLS_MEDIA_UNAVAILABLE");
            }
            const result = await snapshot(
              true,
              messages,
              journal.phase === "idle",
              false,
              journal.retainedMessageCount > records.length,
            );
            return download ? { ...result, download } : result;
          }
          insist(!contentAction, "ENCRYPTED_DM_NOT_ACTIVE");
          return snapshot(true);
        } catch (error) {
          if (error instanceof Error && error.message === "NATIVE_ACCOUNT_RECOVERY_REQUIRED") throw error;
          if (
            action.kind !== "refresh" &&
            action.kind !== "enroll" &&
            action.kind !== "poll"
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
  };
  if (action.kind === "enroll") {
    const prefix = "/api/secure-messages/mls/device/";
    return withNativeDevice({
      mode: "enroll",
      ownerId,
      challenge: (body) => callApi(prefix + "challenge", body),
      complete: (body) => callApi(prefix + "complete", body),
      transport,
    }, use);
  }
  const prefix = "/api/secure-messages/mls/conversation-v3/";
  return withNativeGroupDevice({
    ownerId,
    conversationId,
    challenge: (body) => callApi(prefix + "challenge", body),
    execute: (body) => callApi(prefix + "execute", body),
    transport,
  }, use);
}
