import { createHash, randomBytes } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getS3Client, isS3Configured, S3_OPERATION_TIMEOUT_MS, type S3Config } from "./s3";

/**
 * Unmounted native encrypted-media candidate. No plaintext, decryption key,
 * original MIME/filename, public URL, legacy upload key, or presigned GET is
 * accepted or returned. Socket size and deployment bucket policy still need
 * acceptance testing. Roster/proof checks belong to the native transaction
 * authority, NOT to a client-provided actor or an opaque attachment ID.
 */
export const NATIVE_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const NATIVE_MEDIA_RESERVATION_MS = 5 * 60_000;
export const NATIVE_MEDIA_CONTENT_TYPE = "application/octet-stream";
export const NATIVE_MEDIA_CACHE_CONTROL = "private, no-store";

export type NativeMediaScope = Readonly<{ protocol?: 2 | 3; conversationId: string; generation: number; groupId: string; rosterHash: string; epoch: number }>;
/** Produced by trusted native request-proof code only. Every authority method revalidates the live session, device and generation. */
export type NativeMediaActor = Readonly<{ ownerId: string; sessionId: string; deviceId: string }>;
export type NativeMediaObject = Readonly<{ scope: NativeMediaScope; id: string; size: number }>;
export type NativeMediaReservation = NativeMediaObject & Readonly<{
  ownerId: string; deviceId: string; sessionId: string; expiresAt: Date;
}>;
export type NativeMediaReadGrant = NativeMediaObject & Readonly<{ deliveryReceipt: string }>;

type FaultCode = "invalid_request" | "too_large" | "not_found" | "stale_generation" | "unavailable";
export class NativeMediaFault extends Error {
  constructor(readonly status: number, readonly code: FaultCode) { super(code); }
}
const reject = (status: number, code: FaultCode): never => { throw new NativeMediaFault(status, code); };
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && Buffer.from(v, "base64url").toString("base64url") === v;
const nonempty = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 255 && !/[\u0000-\u001f\u007f]/u.test(v);
const counter = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483646;
const positiveSize = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= NATIVE_MEDIA_MAX_BYTES;
const exactObject = (v: unknown, fields: readonly string[]): boolean => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === fields.length && fields.every(field => Object.hasOwn(v, field));
function requireScope(scope: NativeMediaScope): NativeMediaScope {
  if (!(exactObject(scope, ["conversationId", "generation", "groupId", "rosterHash", "epoch"]) ||
        (exactObject(scope, ["protocol", "conversationId", "generation", "groupId", "rosterHash", "epoch"]) && (scope.protocol===2||scope.protocol===3))) || !nonempty(scope.conversationId) || !counter(scope.generation) ||
      !nonempty(scope.groupId) || !id(scope.rosterHash) || !counter(scope.epoch)) return reject(400, "invalid_request");
  return Object.freeze({ ...scope });
}
function requireActor(actor: NativeMediaActor): NativeMediaActor {
  if (!exactObject(actor, ["ownerId", "sessionId", "deviceId"]) || !nonempty(actor.ownerId) || !nonempty(actor.sessionId) ||
      (typeof actor.deviceId !== "string" || !/^[0-9a-f]{16}$/.test(actor.deviceId))) return reject(400, "invalid_request");
  return Object.freeze({ ...actor });
}
const sameScope = (a: NativeMediaScope, b: NativeMediaScope) => (a.protocol??2)===(b.protocol??2) && a.conversationId === b.conversationId && a.generation === b.generation && a.groupId === b.groupId && a.rosterHash === b.rosterHash && a.epoch === b.epoch;
const active = (signal?: AbortSignal) => { if (signal?.aborted) reject(503, "unavailable"); };
const storageFailure = (): never => reject(503, "unavailable");

/** Never overlaps the ordinary upload key/parser, public CDN or legacy cleanup paths. */
function storageKey(object: NativeMediaObject): string {
  const scope = requireScope(object.scope);
  if (!id(object.id) || !positiveSize(object.size)) reject(400, "invalid_request");
  const namespace = createHash("sha256").update(JSON.stringify([...(scope.protocol===3?["native-mls-media:v3"]:[]),scope.conversationId, scope.generation, scope.groupId, scope.rosterHash, scope.epoch])).digest("hex");
  return `private/native-mls/v1/${namespace}/${object.id}.bin`;
}

export interface NativeMediaStore {
  put(object: NativeMediaObject, ciphertext: Uint8Array, signal?: AbortSignal): Promise<void>;
  get(object: NativeMediaObject, signal?: AbortSignal): Promise<Buffer>;
  /** Worker only, AFTER an authoritative reference-aware retirement check. Never expose a delete endpoint. */
  deleteRetired(object: NativeMediaObject, signal?: AbortSignal): Promise<void>;
}

/** Per-operation transport adapter, injectable for unit tests. */
export type NativeMediaS3Send = (command: PutObjectCommand | GetObjectCommand | DeleteObjectCommand, signal: AbortSignal) => Promise<unknown>;

export function createNativeMediaS3Store(config: S3Config, send?: NativeMediaS3Send): NativeMediaStore {
  // Explicit separate PRIVATE bucket, NO fallback to the ordinary public bucket or CDN. Runtime configuration alone does not prove a provider policy is private; verify externally before enabling.
  const bucket = config.privateBucket;
  if (!bucket || bucket === config.bucket || !isS3Configured(config)) return storageFailure();
  const dispatch: NativeMediaS3Send = send ?? ((command, signal) => {
    const client = getS3Client(config);
    // These are the only three supported commands; no generic URL fetcher or presigning here.
    if (command instanceof PutObjectCommand) return client.send(command, { abortSignal: signal });
    if (command instanceof GetObjectCommand) return client.send(command, { abortSignal: signal });
    return client.send(command, { abortSignal: signal });
  });
  const deadline = (signal?: AbortSignal) => AbortSignal.any([AbortSignal.timeout(S3_OPERATION_TIMEOUT_MS), ...(signal ? [signal] : [])]);
  function expectBody(object: NativeMediaObject, bytes: Uint8Array) {
    const key = storageKey(object);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== object.size) reject(400, "invalid_request");
    return key;
  }
  return {
    async put(object, ciphertext, signal) {
      const key = expectBody(object, ciphertext);
      active(signal);
      const body = Buffer.from(ciphertext);
      const timeout = deadline(signal);
      try {
        // A unique reservation key + conditional create: neither a retry nor a
        // duplicate request may overwrite an existing encrypted object. The
        // checksum is server-derived from opaque bytes, not a client's private descriptor.
        await dispatch(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: NATIVE_MEDIA_CONTENT_TYPE,
          ContentLength: body.length, ContentDisposition: "attachment", CacheControl: NATIVE_MEDIA_CACHE_CONTROL,
          ChecksumSHA256: createHash("sha256").update(body).digest("base64"), IfNoneMatch: "*" }), timeout);
        active(timeout);
      } catch { storageFailure(); }
    },
    async get(object, signal) {
      const key = storageKey(object);
      active(signal);
      const timeout = deadline(signal);
      let body: (AsyncIterable<unknown> & { destroy?: () => unknown }) | undefined;
      try {
        const result = await dispatch(new GetObjectCommand({ Bucket: bucket, Key: key }), timeout) as {
          Body?: AsyncIterable<unknown> & { destroy?: () => unknown };
          ContentLength?: number; ContentType?: string; ContentEncoding?: string;
          CacheControl?: string; ContentDisposition?: string; Metadata?: Record<string, string>;
        };
        body = result.Body;
        // Never allow compressed/active content, inconsistent lengths, custom
        // stored metadata, or a differently cached object through this relay.
        if (!body || typeof body[Symbol.asyncIterator] !== "function" || result.ContentType !== NATIVE_MEDIA_CONTENT_TYPE ||
            result.ContentLength !== object.size || result.ContentEncoding !== undefined || result.CacheControl !== NATIVE_MEDIA_CACHE_CONTROL ||
            result.ContentDisposition !== "attachment" || Object.keys(result.Metadata ?? {}).length) return storageFailure();
        const cancel = () => { body?.destroy?.(); };
        timeout.addEventListener("abort", cancel, { once: true });
        try {
          const bytes = Buffer.alloc(object.size);
          let offset = 0;
          active(timeout);
          for await (const chunk of body) {
            active(timeout);
            if (!(chunk instanceof Uint8Array) || chunk.byteLength > object.size - offset) return storageFailure();
            bytes.set(chunk, offset); offset += chunk.byteLength;
          }
          if (offset !== object.size) return storageFailure();
          active(timeout);
          return bytes;
        } finally { timeout.removeEventListener("abort", cancel); }
      } catch { return storageFailure(); }
      finally { body?.destroy?.(); }
    },
    async deleteRetired(object, signal) {
      const key = storageKey(object);
      active(signal);
      const timeout = deadline(signal);
      try { await dispatch(new DeleteObjectCommand({ Bucket: bucket, Key: key }), timeout); active(timeout); }
      catch { storageFailure(); }
    },
  };
}

/**
 * IMPLEMENTATION CONTRACT, not an implemented ACL. The future adapter must
 * use Neon/Prisma transactions under the canonical Conversation row lock, then
 * the current native generation/device locks. Recheck account/session proof,
 * exact current ACTIVE generation/MLS epoch and live whole roster, privacy
 * policies, and device revocation; no standalone/Matrix/native cross-routing.
 * Store a reservation before S3 dispatch with atomic account/device/group
 * quotas. Never trust ids, proof booleans or membership supplied by JSON.
 */
export interface NativeMediaAuthority {
  /** Atomically reserve a unique ID and bytes; server DB clock + TTL; enforce quotas and expiry. */
  reserve(actor: NativeMediaActor, object: NativeMediaObject, ttlMs: number): Promise<NativeMediaReservation>;
  /** Exact reservation, current owner/device/session + live generation; may only transition reserved->complete before expiry. */
  complete(actor: NativeMediaActor, reservation: NativeMediaReservation): Promise<boolean>;
  /** Atomically mark RESERVED/COMPLETE orphan retired; never retire attached or resurrect stale rows. Queue delayed reference-aware deletion (not immediate on uncertain PUT). */
  abandon(reservation: NativeMediaReservation): Promise<void>;
  /** Exact current generation/epoch + live verified device and ATTACHED object joined to admitted encrypted delivery receipt; no uploader exception or historical fetch. */
  read(actor: NativeMediaActor, scope: NativeMediaScope, attachmentId: string): Promise<NativeMediaReadGrant | null>;
  /** Recheck same grant after S3 retrieval; fail closed on membership/epoch/session/device change or deleted delivery. */
  confirmRead(actor: NativeMediaActor, grant: NativeMediaReadGrant): Promise<boolean>;
}

/**
 * Unmounted candidate media operation boundary. Deliberately omit a public
 * `attach` operation: completion is not publication. A future native delivery
 * transaction must atomically bind the completed id to the real encrypted
 * message callback/receipt using the same scope, current device and session.
 * Read access starts only then. Request/proof validation and rate limits must
 * occur upstream. The server sees ciphertext and length, not encrypted metadata.
 */
export function nativeMediaCandidate(authority: NativeMediaAuthority, storage: NativeMediaStore, maxBytes: number) {
  if (!positiveSize(maxBytes)) reject(400, "invalid_request");
  async function abandon(reservation: NativeMediaReservation) {
    try { await authority.abandon(reservation); } catch { /* A durable expiration/reconciliation job must handle failed retirement. */ }
  }
  return {
    async upload(actorInput: NativeMediaActor, scopeInput: NativeMediaScope, ciphertext: Uint8Array,
      contentType: string, signal?: AbortSignal): Promise<{ id: string }> {
      const actor = requireActor(actorInput), scope = requireScope(scopeInput);
      if (contentType !== NATIVE_MEDIA_CONTENT_TYPE || !(ciphertext instanceof Uint8Array) || ciphertext.byteLength === 0) return reject(400, "invalid_request");
      if (ciphertext.byteLength > maxBytes) return reject(413, "too_large");
      active(signal);
      const bytes = Buffer.from(ciphertext);
      const object = Object.freeze({ scope, id: randomBytes(32).toString("base64url"), size: bytes.length });
      try {
        const reservation = await authority.reserve(actor, object, NATIVE_MEDIA_RESERVATION_MS);
        // Even trusted implementation bugs cannot send bytes to another scope or
        // an arbitrary server-generated key returned by an adapter.
        if (!reservation || reservation.id !== object.id || reservation.size !== object.size || !sameScope(reservation.scope, scope) ||
            reservation.ownerId !== actor.ownerId || reservation.sessionId !== actor.sessionId || reservation.deviceId !== actor.deviceId ||
            !(reservation.expiresAt instanceof Date) || !Number.isFinite(reservation.expiresAt.getTime())) return storageFailure();
        try {
          active(signal);
          await storage.put(object, bytes, signal);
          active(signal);
          if (!await authority.complete(actor, reservation)) return reject(409, "stale_generation");
          active(signal);
          return { id: object.id };
        } catch (error) { await abandon(reservation); throw error; }
      } catch (error) {
        if (error instanceof NativeMediaFault) throw error;
        return storageFailure();
      }
    },
    async download(actorInput: NativeMediaActor, scopeInput: NativeMediaScope, attachmentId: string, signal?: AbortSignal):
      Promise<{ bytes: Buffer; headers: Record<string, string> }> {
      const actor = requireActor(actorInput), scope = requireScope(scopeInput);
      if (!id(attachmentId)) return reject(404, "not_found");
      active(signal);
      try {
        const grant = await authority.read(actor, scope, attachmentId);
        if (!grant || grant.id !== attachmentId || !sameScope(grant.scope, scope) || !positiveSize(grant.size) || grant.size > maxBytes ||
            !nonempty(grant.deliveryReceipt)) return reject(404, "not_found");
        active(signal);
        const bytes = await storage.get({ scope, id: attachmentId, size: grant.size }, signal);
        active(signal);
        if (!(bytes instanceof Uint8Array) || bytes.byteLength !== grant.size) return storageFailure();
        if (!await authority.confirmRead(actor, grant)) return reject(404, "not_found");
        active(signal);
        return { bytes, headers: { "Content-Type": NATIVE_MEDIA_CONTENT_TYPE, "Content-Length": String(bytes.length),
          "Cache-Control": NATIVE_MEDIA_CACHE_CONTROL, "Content-Disposition": "attachment", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } };
      } catch (error) {
        if (error instanceof NativeMediaFault) throw error;
        return storageFailure();
      }
    },
  };
}
