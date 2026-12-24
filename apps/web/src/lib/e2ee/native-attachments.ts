/**
 * Protocol-neutral native encrypted-file boundary. The maintained Rust/WASM
 * attachment implementation does not need a Matrix account or homeserver.
 * The file's encryption metadata is authenticated by the *MLS application
 * message*, not by an ordinary upload, object ID, or this parser.
 *
 * This module is deliberately not mounted in the app. A future native media
 * transport must bind every reservation/read to a verified device, exact
 * logical conversation generation, current membership and a private bucket.
 */
export const MAX_NATIVE_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_NATIVE_ATTACHMENT_ENVELOPE_BYTES = 2048;
export const NATIVE_ATTACHMENT_CONTENT_TYPE = "application/octet-stream";

interface FileEncryption {
  v: "v2";
  key: { alg: "A256CTR"; ext: true; kty: "oct"; key_ops: ["encrypt", "decrypt"]; k: string };
  iv: string;
  hashes: { sha256: string };
}
export interface NativeAttachmentEnvelope {
  v: 1;
  type: "attachment";
  attachment: { id: string; name: string; mime: string; size: number; encryption: FileEncryption };
}
export interface NativeAttachmentPort {
  /** Upload raw ciphertext, never multipart, clear metadata, or the MLS plaintext. The receipt may contain only an opaque ID. */
  uploadCiphertext(bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<unknown>;
  /** Fetch by an opaque ID, using a locally assembled, authenticated native media route. Never follow a redirect. */
  downloadCiphertext(id: string, signal?: AbortSignal): Promise<Response>;
}

const invalid = (): never => { throw new Error("native-attachment-invalid"); };
const unavailable = (): never => { throw new Error("native-attachment-unavailable"); };
const active = (signal?: AbortSignal) => { if (signal?.aborted) unavailable(); };
async function safely<T>(work: () => T | Promise<T>): Promise<T> {
  // SDK, transport and browser exceptions can contain private payloads or
  // signed URLs. The app should receive a stable code, not that detail.
  try { return await work(); } catch { return unavailable(); }
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: unknown, fields: readonly string[]): v is Record<string, unknown> => record(v) &&
  Object.keys(v).length === fields.length && fields.every(field => Object.hasOwn(v, field));
// An MLS worker/iframe or the browser's native TextEncoder can return a byte
// array from another JavaScript realm. `instanceof` incorrectly rejects it.
// Consult the typed-array intrinsic (not a spoofable own Symbol.toStringTag)
// while keeping DataView and every non-byte typed array outside the parser.
const typedArrayName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)?.get;
const isByteArray = (value: unknown): value is Uint8Array => ArrayBuffer.isView(value) && typedArrayName?.call(value) === "Uint8Array";
const validSize = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= MAX_NATIVE_ATTACHMENT_BYTES;
const validMime = (v: unknown): v is string => typeof v === "string" && v.length <= 127 && /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(v);
const validName = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 160 && v.trim() === v &&
  !/[.]$/.test(v) && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(v) &&
  !/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(v);
// IDs are opaque and URL-free. The server must issue high-entropy IDs; their
// syntax is not authorization and does not prove a reservation or ownership.
const validId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{22,128}$/.test(v);
// The audited SDK's v2 encryption-info encoding uses unpadded base64, or
// base64url for the JWK. Accept only the canonical expected byte lengths.
const b64 = (v: unknown, length: 22 | 43, url = false): v is string => typeof v === "string" &&
  v.length === length && (url ? /^[A-Za-z0-9_-]+$/ : /^[A-Za-z0-9+/]+$/).test(v) &&
  (length === 22 ? "AQgw" : "AEIMQUYcgkosw048").includes(v[length - 1]!);

function encryptionInfo(v: unknown): FileEncryption | undefined {
  if (!exact(v, ["v", "key", "iv", "hashes"]) || v.v !== "v2" || !b64(v.iv, 22) ||
      !exact(v.hashes, ["sha256"]) || !b64(v.hashes.sha256, 43) ||
      !exact(v.key, ["alg", "ext", "kty", "key_ops", "k"]) || v.key.alg !== "A256CTR" || v.key.ext !== true ||
      v.key.kty !== "oct" || !b64(v.key.k, 43, true) || !Array.isArray(v.key.key_ops) || v.key.key_ops.length !== 2 ||
      !v.key.key_ops.includes("encrypt") || !v.key.key_ops.includes("decrypt")) return;
  return { v: "v2", key: { alg: "A256CTR", ext: true, kty: "oct", key_ops: ["encrypt", "decrypt"], k: v.key.k },
    iv: v.iv, hashes: { sha256: v.hashes.sha256 } };
}
function envelope(value: unknown): NativeAttachmentEnvelope | undefined {
  if (!exact(value, ["v", "type", "attachment"]) || value.v !== 1 || value.type !== "attachment" ||
      !exact(value.attachment, ["id", "name", "mime", "size", "encryption"])) return;
  const { id, name, mime, size } = value.attachment;
  const encryption = encryptionInfo(value.attachment.encryption);
  if (!validId(id) || !validName(name) || !validMime(mime) || !validSize(size) || !encryption) return;
  return { v: 1, type: "attachment", attachment: { id, name, mime, size, encryption } };
}

/**
 * Read ONLY authenticated plaintext released by the maintained MLS receiver
 * after group/epoch/sender checks. This structural parser does not perform
 * that authentication. Canonical encoding avoids alternate/duplicate fields.
 */
export function readAuthenticatedNativeAttachment(mlsPlaintext: Uint8Array): NativeAttachmentEnvelope | undefined {
  if (!isByteArray(mlsPlaintext) || mlsPlaintext.byteLength === 0 || mlsPlaintext.byteLength > MAX_NATIVE_ATTACHMENT_ENVELOPE_BYTES) return;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(mlsPlaintext);
    const parsed = envelope(JSON.parse(text));
    return parsed && JSON.stringify(parsed) === text ? parsed : undefined;
  } catch { return; }
}

/**
 * Encrypt before invoking the storage port. Returns ONLY the application
 * plaintext to pass into MLS encryption. Never send these bytes to upload,
 * tRPC, notification, logging, or ordinary chat APIs. Caller must clear the
 * returned byte array after successful encryption or cancellation.
 */
export async function uploadNativeAttachment(file: File, port: NativeAttachmentPort, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  active(signal);
  const { name, size } = file;
  if (!validName(name) || !validSize(size)) invalid();
  const mime = validMime(file.type) ? file.type : NATIVE_ATTACHMENT_CONTENT_TYPE;
  const wasm = await safely(() => import("@matrix-org/matrix-sdk-crypto-wasm"));
  await safely(() => wasm.initAsync()); active(signal);
  const plaintext = new Uint8Array(await safely(() => file.arrayBuffer()));
  let encrypted: InstanceType<typeof wasm.EncryptedAttachment> | undefined;
  try {
    active(signal);
    if (plaintext.byteLength !== size) invalid();
    encrypted = await safely(() => wasm.Attachment.encrypt(plaintext));
  } finally { plaintext.fill(0); }
  try {
    const info = encrypted.mediaEncryptionInfo;
    if (!info) return unavailable();
    const metadata = encryptionInfo(await safely(() => JSON.parse(info) as unknown));
    const ciphertext = Uint8Array.from(encrypted.encryptedData);
    if (!metadata || ciphertext.byteLength !== size) return unavailable();
    active(signal);
    // The port sees only a ciphertext byte array and cancellation signal.
    const receipt = await safely(() => port.uploadCiphertext(ciphertext, signal));
    active(signal);
    if (!exact(receipt, ["id"]) || !validId(receipt.id)) return invalid();
    const appMessage: NativeAttachmentEnvelope = { v: 1, type: "attachment", attachment: {
      id: receipt.id, name, mime, size, encryption: metadata,
    } };
    const bytes = new TextEncoder().encode(JSON.stringify(appMessage));
    if (!readAuthenticatedNativeAttachment(bytes)) { bytes.fill(0); return invalid(); }
    return bytes;
  } finally { encrypted.free(); }
}

/** Read bounded opaque storage bytes; a stalled stream must stop when the native session closes. */
async function readCiphertext(response: Response, size: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const length = response.headers.get("content-length");
  const unsuitable = !response.ok || response.redirected || response.headers.get("content-type") !== NATIVE_ATTACHMENT_CONTENT_TYPE ||
    response.headers.has("content-encoding") || (length !== null && (!/^\d+$/.test(length) || Number(length) !== size));
  if (unsuitable || signal?.aborted || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    return invalid();
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      if (signal?.aborted) { cancel(); return unavailable(); }
      const { done, value } = await safely(() => reader.read());
      active(signal);
      if (done) break;
      if (!isByteArray(value) || value.byteLength > size - offset) { cancel(); return invalid(); }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== size) return invalid();
    return bytes;
  } finally { signal?.removeEventListener("abort", cancel); reader.releaseLock(); }
}

/**
 * Decrypt after authenticating the MLS application message. The SDK checks
 * the downloaded ciphertext digest against the authenticated descriptor. The
 * original MIME is display-only, never used to create an active Blob.
 */
export async function downloadNativeAttachment(mlsPlaintext: Uint8Array, port: NativeAttachmentPort, signal?: AbortSignal): Promise<{name: string; blob: Blob}> {
  active(signal);
  const parsed = readAuthenticatedNativeAttachment(mlsPlaintext);
  if (!parsed) return invalid();
  const { id, name, size, encryption } = parsed.attachment;
  const response = await safely(() => port.downloadCiphertext(id, signal));
  const bytes = await readCiphertext(response, size, signal);
  const wasm = await safely(() => import("@matrix-org/matrix-sdk-crypto-wasm"));
  await safely(() => wasm.initAsync()); active(signal);
  const encrypted = await safely(() => new wasm.EncryptedAttachment(bytes, JSON.stringify(encryption)));
  let plaintext: Uint8Array | undefined;
  try {
    try { plaintext = wasm.Attachment.decrypt(encrypted); } catch { return invalid(); }
    if (plaintext.byteLength !== size) return invalid();
    active(signal);
    return { name, blob: new Blob([Uint8Array.from(plaintext)], { type: NATIVE_ATTACHMENT_CONTENT_TYPE }) };
  } finally { plaintext?.fill(0); encrypted.free(); }
}

/** An explicit download gesture may use this lease and must revoke it; never render it inline. */
export function nativeAttachmentObjectUrl(blob: Blob): {url: string; revoke: () => void} {
  if (!validSize(blob.size) || blob.type !== NATIVE_ATTACHMENT_CONTENT_TYPE) return invalid();
  const url = URL.createObjectURL(blob);
  let revoked = false;
  return { url, revoke() { if (!revoked) { revoked = true; URL.revokeObjectURL(url); } } };
}
