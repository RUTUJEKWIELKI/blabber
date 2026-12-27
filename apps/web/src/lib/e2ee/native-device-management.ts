import { z } from "zod";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";
import { accountRecoveryResetProof, assertAccountRecoveryCredential, assertFreshRecoveryCredential, canonicalRecoveryPublicKey,
  NATIVE_RECOVERY_RESET_CONFIRMATION, type NativeAccountRecoveryCredential } from "./native-account-recovery";
import { nativeApiOrigin, nativeProductionDmBuild } from "./native-dm-config";
import { pilotRuntimeAvailable } from "./pilot-config";
import {
  forgetRetiredNativeLocalDevice,
  peerFingerprint,
  readNativeLocalDevice,
  withNativeDevice,
  type NativeLocalDevice,
} from "./native-dm-device.mjs";

const prefix = "/api/secure-messages/mls/device/";
const id = z.string().regex(/^[0-9a-f]{16}$/);
const isoDate = z.string().refine(value => {
  try { return new Date(value).toISOString() === value; } catch { return false; }
});
const deviceListSchema = z.strictObject({
  devices: z.array(z.strictObject({ id, createdAt: isoDate, revokedAt: isoDate.nullable() })).max(128),
  credentialState: z.literal("candidate"),
}).refine(value => new Set(value.devices.map(device => device.id)).size === value.devices.length);
export type RegisteredNativeDevice = z.infer<typeof deviceListSchema>["devices"][number];
export type NativeDeviceInventory = { devices: RegisteredNativeDevice[]; local: NativeLocalDevice | null };

function nativeDeviceApiOrigin() {
  const origin = nativeApiOrigin(getServerOrigin() || (typeof location !== "undefined" ? location.origin : ""), "device");
  if (!origin) throw Error("NATIVE_DEVICE_RUNTIME_UNAVAILABLE");
  return origin;
}
async function call(action: "list" | "revoke" | "challenge" | "complete" | "recovery-status" | "recovery-reset-challenge" | "recovery-reset-complete", body: object, signal?: AbortSignal) {
  // Only an explicit user interaction calls this module, and a step-up refusal
  // occurs before any admission. Retry that same exact authorized payload once.
  const serialized = JSON.stringify(body);
  const apiOrigin = nativeDeviceApiOrigin();
  const verifyOrigin = () => {
    if (nativeDeviceApiOrigin() !== apiOrigin) throw Error("NATIVE_DEVICE_RUNTIME_UNAVAILABLE");
  };
  const perform = async () => {
    verifyOrigin();
    const result = await fetch(apiOrigin + prefix + action, {
      method: "POST", credentials: "include", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: serialized,
      referrerPolicy: "no-referrer", signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
    });
    verifyOrigin();
    const data: unknown = await result.json();
    verifyOrigin();
    signal?.throwIfAborted();
    return { result, data };
  };
  let response = await perform();
  if (action !== "recovery-reset-complete" && response.result.status === 403 && z.object({ error: z.literal("step_up_required") }).safeParse(response.data).success) {
    if (!(await requestStepUp())) throw Error("NATIVE_DEVICE_STEP_UP_CANCELLED");
    signal?.throwIfAborted();
    response = await perform();
  }
  if (!response.result.ok) {
    if (z.object({error: z.literal("recovery_original_device_required")}).safeParse(response.data).success) throw Error("NATIVE_RECOVERY_EXISTING_DEVICE_REQUIRED");
    throw Error("NATIVE_DEVICE_REQUEST_REJECTED");
  }
  return response.data;
}
async function verifyRuntime() {
  nativeDeviceApiOrigin();
  if (!(await pilotRuntimeAvailable()) || typeof navigator.storage?.getDirectory !== "function") throw Error("NATIVE_DEVICE_RUNTIME_UNAVAILABLE");
}
async function list(ownerId: string): Promise<RegisteredNativeDevice[]> {
  return deviceListSchema.parse(await call("list", { expectedOwnerId: ownerId })).devices;
}
export async function inspectNativeLocalDevice(ownerId: string) {
  await verifyRuntime();
  return readNativeLocalDevice(ownerId);
}
export async function getNativeDeviceInventory(ownerId: string): Promise<NativeDeviceInventory> {
  await verifyRuntime();
  const devices = await list(ownerId);
  const local = await readNativeLocalDevice(ownerId);
  return { devices, local };
}
const recoveryStatusSchema = z.strictObject({
  required: z.boolean(), configured: z.boolean(), publicKey: z.string().refine(canonicalRecoveryPublicKey).nullable(),
}).refine(value => value.configured === (value.publicKey !== null));
export type NativeRecoveryStatus = z.infer<typeof recoveryStatusSchema>;
export async function readNativeRecoveryStatus(ownerId: string, signal?: AbortSignal): Promise<NativeRecoveryStatus> {
  return recoveryStatusSchema.parse(await call("recovery-status", {expectedOwnerId: ownerId}, signal));
}

/** Preflight before persisting a pending local enrollment. The server independently checks
 * the root again transactionally at completion; an optimistic status is not authorization. */
export async function validateNativeRecoverySetup(ownerId: string, mode: "enroll" | "check", recovery?: NativeAccountRecoveryCredential) {
  if (recovery) assertAccountRecoveryCredential(recovery);
  const status = await readNativeRecoveryStatus(ownerId);
  if (recovery && status.configured && recovery.publicKey !== status.publicKey) throw Error("NATIVE_RECOVERY_WRONG_ACCOUNT");
  if (recovery && !status.configured) assertFreshRecoveryCredential(recovery);
  if (mode === "enroll") {
    if ((status.required || status.configured) && !recovery) throw Error("NATIVE_RECOVERY_REQUIRED");
    if (recovery && !status.configured && (await list(ownerId)).length > 0) throw Error("NATIVE_RECOVERY_EXISTING_DEVICE_REQUIRED");
  }
}
export async function setupOrCheckNativeDevice(ownerId: string, mode: "enroll" | "check", recovery?: NativeAccountRecoveryCredential, trustProfile?: "tofu-v1") {
  await verifyRuntime();
  return withNativeDevice({ ownerId, mode, recovery, trustProfile,
    challenge: body => call("challenge", body), complete: body => call("complete", body),
  }, async device => ({ deviceId: device.identity.deviceId, fingerprint: await peerFingerprint(device.identity) }));
}
/** Explicit recovery after a lost enrollment response. This uses only the
 * existing device check API; it never replays the original enrollment. */
export async function resumeNativePendingDevice(ownerId: string, deviceId: string) {
  id.parse(deviceId);
  await verifyRuntime();
  return withNativeDevice({ ownerId, mode: "check", resumePendingDeviceId: deviceId,
    challenge: body => call("challenge", body), complete: body => call("complete", body),
  }, async device => ({ deviceId: device.identity.deviceId, fingerprint: await peerFingerprint(device.identity) }));
}
const resetVersion = z.number().int().min(1).max(128);
const resetChallenge = z.strictObject({
  confirmation: z.literal(NATIVE_RECOVERY_RESET_CONFIRMATION), origin: z.string(), expectedOwnerId: z.string(), accountUuid: z.string().uuid(),
  challengeId: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/), expiresAt: isoDate, version: resetVersion,
  publicKey: z.string().refine(canonicalRecoveryPublicKey),
});
const resetCompletion = z.strictObject({
  reset: z.literal(true), publicKey: z.string().refine(canonicalRecoveryPublicKey), version: resetVersion, revokedDevices: z.number().int().min(0).max(128),
});
/** Called only after saving a NEW file and separately confirming permanent loss of previous access.
 * Never invoked by an import/read; if the final network response is lost, check status, don't replay it.
 * Revocation takes place server-side. Nothing silently erases IndexedDB, local pins or cached history. */
export async function resetNativeAccountRecovery(ownerId: string, newCredential: NativeAccountRecoveryCredential,
  confirmation: typeof NATIVE_RECOVERY_RESET_CONFIRMATION, signal?: AbortSignal) {
  if (confirmation !== NATIVE_RECOVERY_RESET_CONFIRMATION || !nativeProductionDmBuild) throw Error("NATIVE_RECOVERY_RESET_UNAVAILABLE");
  assertFreshRecoveryCredential(newCredential);
  signal?.throwIfAborted();
  await verifyRuntime();
  const origin = nativeDeviceApiOrigin(), publicKey = newCredential.publicKey;
  const c = resetChallenge.parse(await call("recovery-reset-challenge", {expectedOwnerId:ownerId,publicKey,confirmation}, signal));
  const assertCurrent = () => {
    signal?.throwIfAborted();
    const ttl = Date.parse(c.expiresAt) - Date.now();
    if (nativeDeviceApiOrigin() !== origin || c.origin !== origin || c.expectedOwnerId !== ownerId || c.publicKey !== publicKey ||
      ttl <= 0 || ttl > 3 * 60_000) throw Error("NATIVE_RECOVERY_RESET_INVALID_CHALLENGE");
  };
  assertCurrent();
  const proof = await accountRecoveryResetProof(newCredential, c);
  assertCurrent();
  const result = resetCompletion.parse(await call("recovery-reset-complete", {expectedOwnerId:ownerId,challengeId:c.challengeId,proof,confirmation}, signal));
  if (result.publicKey !== publicKey || result.version !== c.version) throw Error("NATIVE_RECOVERY_RESET_NOT_ACKNOWLEDGED");
  return result;
}
export async function revokeNativeDevice(ownerId: string, deviceId: string) {
  await verifyRuntime();
  id.parse(deviceId);
  z.strictObject({ revoked: z.literal(true) }).parse(await call("revoke", { expectedOwnerId: ownerId, deviceId }));
}
export async function forgetNativeBrowserDevice(ownerId: string, deviceId: string) {
  await verifyRuntime();
  id.parse(deviceId);
  return forgetRetiredNativeLocalDevice(ownerId, deviceId, async expected => {
    // Absence is only consulted within an authoritative complete owner list;
    // the server bounds the lifetime inventory to exactly the same 128 rows.
    const records = await list(ownerId);
    return !records.some(record => record.id === expected && record.revokedAt === null);
  });
}
