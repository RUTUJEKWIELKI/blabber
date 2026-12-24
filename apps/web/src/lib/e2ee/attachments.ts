import { MsgType } from "matrix-js-sdk/lib/@types/event.js";
import type { EncryptedFile } from "matrix-js-sdk/lib/@types/media.js";
import { normalizedHomeserver, fail } from "./policy";

// Rust/WASM holds the whole file in memory. Keep the pilot bounded on mobile.
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const OPAQUE = "application/octet-stream";
const MAX_RESPONSE_BYTES = 4 * 1024;

export type EncryptedFileDescriptor = EncryptedFile;
export interface EncryptedAttachmentContent {
  msgtype: MsgType.File;
  body: string;
  filename: string;
  info: { size: number; mimetype: string };
  file: EncryptedFileDescriptor;
}
export interface SecureAttachment {
  name: string;
  mime: string;
  size: number;
  file: EncryptedFileDescriptor;
}
export interface SecureMediaTransport {
  /** HTTPS origin of the pinned homeserver (which may differ from its Matrix server name). */
  origin: string;
  serverName: string;
  accessToken: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const validSize = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= MAX_ATTACHMENT_BYTES;
const validMime = (v: unknown): v is string => typeof v === "string" && v.length <= 127 && /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(v);
const validName = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 160 &&
  v.trim() === v && !/^\.+$/.test(v) && !/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(v);
// Matrix v2 descriptors use unpadded base64 (base64url for the JWK).
// The final character must have zero unused bits for the expected byte length.
const b64 = (v: unknown, length: 22 | 43, url = false): v is string => typeof v === "string" &&
  v.length === length && (url ? /^[A-Za-z0-9_-]+$/ : /^[A-Za-z0-9+/]+$/).test(v) &&
  (length === 22 ? "AQgw" : "AEIMQUYcgkosw048").includes(v[length - 1]!);

function localMediaId(url: unknown, serverName: string): string | undefined {
  if (typeof url !== "string" || url.length > 512 || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(serverName)) return;
  const match = /^mxc:\/\/([^/]+)\/([A-Za-z0-9_-]{1,255})$/.exec(url);
  return match && match[1] === serverName ? match[2] : undefined;
}

function descriptor(value: unknown, serverName: string): EncryptedFileDescriptor | undefined {
  if (!record(value) || typeof value.url !== "string" || !localMediaId(value.url, serverName) || value.v !== "v2") return;
  const { key, hashes, iv } = value;
  if (!record(key) || !record(hashes) || key.kty !== "oct" || key.alg !== "A256CTR" || key.ext !== true ||
      !Array.isArray(key.key_ops) || key.key_ops.length !== 2 || !key.key_ops.includes("encrypt") || !key.key_ops.includes("decrypt") ||
      !b64(key.k, 43, true) || !b64(hashes.sha256, 43) || !b64(iv, 22)) return;
  // Copy only the authenticated descriptor fields the maintained Rust reader needs.
  return { url: value.url, v: "v2", iv, hashes: { sha256: hashes.sha256 },
    key: { alg: "A256CTR", kty: "oct", k: key.k, ext: true, key_ops: ["encrypt", "decrypt"] } };
}

/** Call only after authenticating the sender and decrypting the envelope with the room SDK. */
export function readEncryptedAttachment(content: unknown, serverName: string): SecureAttachment | undefined {
  if (!record(content) || content.msgtype !== "m.file" || "url" in content || !record(content.info) ||
      "thumbnail_url" in content.info || "thumbnail_file" in content.info || !validSize(content.info.size)) return;
  const name = content.filename ?? content.body;
  if (!validName(name) || !validMime(content.info.mimetype)) return;
  const file = descriptor(content.file, serverName);
  return file ? { name, size: content.info.size, mime: content.info.mimetype, file } : undefined;
}

/** Assemble the URL locally: never send a Matrix token to an event-provided HTTP URL or follow redirects. */
async function mediaRequest(path: string, media: SecureMediaTransport, init: RequestInit): Promise<Response> {
  const origin = normalizedHomeserver(media.origin);
  if (!media.accessToken || media.signal?.aborted) fail("unavailable");
  const url = new URL(path, origin);
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + media.accessToken);
  const response = await (media.fetchFn ?? fetch)(url, { ...init, headers, signal: media.signal, credentials: "omit",
    cache: "no-store", referrerPolicy: "no-referrer", redirect: "error" });
  if (media.signal?.aborted || !response.ok || response.redirected || (response.url && response.url !== url.href)) {
    void response.body?.cancel().catch(() => undefined);
    fail("network");
  }
  return response;
}

/** Do not allocate an unbounded response, even if Content-Length is missing or false. */
async function readBounded(response: Response, limit: number, signal?: AbortSignal, exactSize = false): Promise<Uint8Array<ArrayBuffer>> {
  const hint = response.headers.get("content-length");
  if (hint !== null && (!/^\d+$/.test(hint) || Number(hint) > limit ||
      (exactSize && !response.headers.has("content-encoding") && Number(hint) !== limit))) {
    void response.body?.cancel().catch(() => undefined);
    fail("invalid");
  }
  if (!response.body) fail("network");
  const reader = response.body.getReader();
  // Cancellation must also release a suspended read, including for custom transports.
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  const result = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      if (signal?.aborted) { cancel(); fail("unavailable"); }
      const { done, value } = await reader.read();
      if (signal?.aborted) fail("unavailable");
      if (done) break;
      if (value.byteLength > limit - length) {
        cancel();
        fail("invalid");
      }
      result.set(value, length);
      length += value.byteLength;
    }
  } finally { signal?.removeEventListener("abort", cancel); reader.releaseLock(); }
  return result.subarray(0, length);
}

/** Returns room-event plaintext for the Matrix SDK to encrypt, never for a normal message endpoint. */
export async function uploadEncryptedAttachment(file: File, media: SecureMediaTransport): Promise<EncryptedAttachmentContent> {
  if (!validSize(file.size) || !validName(file.name) || media.signal?.aborted) fail("invalid");
  const mime = validMime(file.type) ? file.type : OPAQUE;
  const wasm = await import("@matrix-org/matrix-sdk-crypto-wasm");
  await wasm.initAsync();
  if (media.signal?.aborted) fail("unavailable");
  const plain = new Uint8Array(await file.arrayBuffer());
  let attachment: InstanceType<typeof wasm.EncryptedAttachment> | undefined;
  try {
    if (plain.length !== file.size || media.signal?.aborted) fail("invalid");
    attachment = wasm.Attachment.encrypt(plain);
  } finally { plain.fill(0); }
  try {
    const raw = attachment.mediaEncryptionInfo;
    if (!raw) fail("unavailable");
    const bytes = attachment.encryptedData;
    const response = await mediaRequest("/_matrix/media/v3/upload", media, {
      method: "POST", headers: { "Content-Type": OPAQUE },
      body: Uint8Array.from(bytes),
    });
    const receiptBytes = await readBounded(response, MAX_RESPONSE_BYTES, media.signal);
    let receipt: unknown;
    try { receipt = JSON.parse(new TextDecoder().decode(receiptBytes)); }
    catch { return fail("invalid"); }
    const encryptedFile = descriptor({ ...JSON.parse(raw), url: record(receipt) && receipt.content_uri }, media.serverName);
    if (!encryptedFile || media.signal?.aborted) fail("invalid");
    return { msgtype: MsgType.File, body: file.name, filename: file.name, info: { size: file.size, mimetype: mime }, file: encryptedFile };
  } finally { attachment.free(); }
}

/** Must be reached from a newly checked encrypted event; accept no arbitrary fetch URL or room-supplied token. */
export async function downloadEncryptedAttachment(attachment: SecureAttachment, media: SecureMediaTransport): Promise<Blob> {
  const valid = descriptor(attachment.file, media.serverName);
  if (!valid || !validSize(attachment.size) || !validName(attachment.name) || !validMime(attachment.mime)) fail("invalid");
  const id = localMediaId(valid.url, media.serverName)!;
  // Authenticated Matrix 1.11+ download; no anonymous, remote-media, or legacy route fallback.
  const path = "/_matrix/client/v1/media/download/" + encodeURIComponent(media.serverName) + "/" + encodeURIComponent(id);
  const response = await mediaRequest(path, media, { method: "GET" });
  const bytes = await readBounded(response, attachment.size, media.signal, true);
  if (bytes.length !== attachment.size || media.signal?.aborted) fail("invalid");
  const wasm = await import("@matrix-org/matrix-sdk-crypto-wasm");
  await wasm.initAsync();
  if (media.signal?.aborted) fail("unavailable");
  const { url: _ignored, ...encryptionInfo } = valid;
  const encrypted = new wasm.EncryptedAttachment(bytes, JSON.stringify(encryptionInfo));
  let plaintext: Uint8Array | undefined;
  try {
    // Rust verifies the ciphertext hash from the authenticated event before releasing usable plaintext.
    try { plaintext = wasm.Attachment.decrypt(encrypted); } catch { return fail("invalid"); }
    if (plaintext.length !== attachment.size || media.signal?.aborted) fail("invalid");
    // Opaque download only: never allow active SVG, HTML or script to execute under the application origin.
    return new Blob([Uint8Array.from(plaintext)], { type: OPAQUE });
  } finally { plaintext?.fill(0); encrypted.free(); }
}

/** Used only for a user-initiated download, not for rendering HTML or embedding untrusted file content. */
export function attachmentObjectUrl(blob: Blob): { url: string; revoke: () => void } {
  if (!validSize(blob.size) || blob.type !== OPAQUE) fail("invalid");
  const url = URL.createObjectURL(blob);
  let revoked = false;
  return { url, revoke() { if (!revoked) { revoked = true; URL.revokeObjectURL(url); } } };
}
