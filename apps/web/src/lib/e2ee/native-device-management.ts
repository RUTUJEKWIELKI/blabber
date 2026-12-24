import { z } from "zod";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";
import { nativeDmEnabled } from "./native-dm-config";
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

const loopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
function nativeDeviceApiOrigin() {
  const api = new URL(getServerOrigin() || location.origin);
  if (!nativeDmEnabled() || !globalThis.isSecureContext || !navigator.serviceWorker || navigator.serviceWorker.controller ||
    !loopback(location.hostname) || !loopback(api.hostname) || !["http:", "https:"].includes(api.protocol) || api.pathname !== "/" ||
    api.username || api.password || api.search || api.hash) throw Error("NATIVE_DEVICE_RUNTIME_UNAVAILABLE");
  return api.origin;
}
async function call(action: "list" | "revoke" | "challenge" | "complete", body: object) {
  // Only an explicit user interaction calls this module, and a step-up refusal
  // occurs before any admission. Retry that same exact authorized payload once.
  const serialized = JSON.stringify(body);
  const perform = async () => {
    const result = await fetch(nativeDeviceApiOrigin() + prefix + action, {
      method: "POST", credentials: "include", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: serialized,
      signal: AbortSignal.timeout(20_000),
    });
    nativeDeviceApiOrigin();
    const data: unknown = await result.json();
    nativeDeviceApiOrigin();
    return { result, data };
  };
  let response = await perform();
  if (response.result.status === 403 && z.object({ error: z.literal("step_up_required") }).safeParse(response.data).success) {
    if (!(await requestStepUp())) throw Error("NATIVE_DEVICE_STEP_UP_CANCELLED");
    response = await perform();
  }
  if (!response.result.ok) throw Error("NATIVE_DEVICE_REQUEST_REJECTED");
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
export async function setupOrCheckNativeDevice(ownerId: string, mode: "enroll" | "check") {
  await verifyRuntime();
  return withNativeDevice({ ownerId, mode,
    challenge: body => call("challenge", body), complete: body => call("complete", body),
  }, async device => ({ deviceId: device.identity.deviceId, fingerprint: await peerFingerprint(device.identity) }));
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
