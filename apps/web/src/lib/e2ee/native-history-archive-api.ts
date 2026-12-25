import { z } from "zod";
import { getServerOrigin } from "@/lib/server-url";
import { requestStepUp } from "@/lib/step-up";
import { nativeHistoryArchiveEnabled } from "./native-dm-config";
import { NATIVE_HISTORY_MAX_ENCRYPTED_BYTES } from "./native-history-archive";
const prefix = "/api/secure-messages/mls/history-archive/";
const statusShape = {
  revision: z.number().int().min(0).max(1_000_000_000), present: z.boolean(),
  size: z.number().int().min(0).max(NATIVE_HISTORY_MAX_ENCRYPTED_BYTES), updatedAt: z.string().datetime().nullable(),
};
const statusSchema = z.strictObject(statusShape).refine(value => value.present === (value.size > 0) && (!value.present || value.revision > 0));
const readSchema = z.strictObject({ ...statusShape, ciphertext: z.string().max(Math.ceil(NATIVE_HISTORY_MAX_ENCRYPTED_BYTES*4/3)).regex(/^[A-Za-z0-9_-]+$/) }).refine(value => value.present && value.size > 0 && value.revision > 0);
export type NativeArchiveStatus = z.infer<typeof statusSchema>;
const loopback = (hostname: string) => ["localhost", "127.0.0.1"].includes(hostname);
function origin() {
  const unavailable = () => Error("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
  if (!nativeHistoryArchiveEnabled() || !globalThis.isSecureContext || !navigator.serviceWorker || navigator.serviceWorker.controller) {
    throw unavailable();
  }
  const configured = getServerOrigin() || location.origin;
  let api: URL;
  try { api = new URL(configured); } catch { throw unavailable(); }
  // HTTP remains available on the existing trustworthy loopback fixture.
  // An HTTPS document must use an HTTPS loopback API, never downgrade to HTTP.
  // Require one canonical exact origin rather than normalizing URL aliases.
  if (!loopback(api.hostname) || api.protocol !== location.protocol || !["http:", "https:"].includes(api.protocol) ||
    api.origin !== configured || api.pathname !== "/" || api.username || api.password || api.search || api.hash) {
    throw unavailable();
  }
  return api.origin;
}

export function encodeArchiveBytes(bytes: Uint8Array): string {
  if (bytes.length > NATIVE_HISTORY_MAX_ENCRYPTED_BYTES) throw Error("NATIVE_ARCHIVE_SIZE");
  let raw = "";
  for (let offset=0; offset<bytes.length; offset+=8192) raw += String.fromCharCode(...bytes.subarray(offset, offset+8192));
  return btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g, "");
}
function decode(value: string) {
  const bytes = Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
  if (encodeArchiveBytes(bytes) !== value) throw Error("NATIVE_ARCHIVE_ENCODING");
  return bytes;
}
async function call(action: "status" | "read" | "save" | "delete", body: object) {
  // The key is never part of these exact request bodies.
  const serialized = JSON.stringify(body);
  const apiOrigin = origin();
  const sameOrigin = () => {
    if (origin() !== apiOrigin) throw Error("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
  };
  const perform = async () => {
    sameOrigin();
    const result = await fetch(apiOrigin+prefix+action, {method:"POST",credentials:"include",redirect:"error",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:serialized,signal:AbortSignal.timeout(20000)});
    sameOrigin();
    const data: unknown = await result.json();
    sameOrigin(); return {result,data};
  };
  let response = await perform();
  if (response.result.status === 403 && z.object({error:z.literal("step_up_required")}).safeParse(response.data).success) {
    if (!await requestStepUp()) throw Error("NATIVE_ARCHIVE_STEP_UP_CANCELLED");
    response = await perform();
  }
  if (!response.result.ok) throw Error("NATIVE_ARCHIVE_OPERATION_REJECTED");
  return response.data;
}
export async function nativeArchiveStatus(ownerId: string): Promise<NativeArchiveStatus> {
  return statusSchema.parse(await call("status", {expectedOwnerId:ownerId}));
}
export async function readNativeArchive(ownerId: string) {
  const value = readSchema.parse(await call("read", {expectedOwnerId:ownerId}));
  const ciphertext = decode(value.ciphertext);
  if (ciphertext.length !== value.size) throw Error("NATIVE_ARCHIVE_SIZE");
  return ciphertext;
}
export async function saveNativeArchive(ownerId:string, expectedRevision:number, receipt:string, ciphertext:Uint8Array) {
  return statusSchema.parse(await call("save",{expectedOwnerId:ownerId,expectedRevision,receipt,ciphertext:encodeArchiveBytes(ciphertext)}));
}
export async function deleteNativeArchive(ownerId:string, expectedRevision:number, receipt:string) {
  return statusSchema.parse(await call("delete",{expectedOwnerId:ownerId,expectedRevision,receipt,confirm:"delete_history_archive"}));
}
