import { randomUUID } from "node:crypto";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { createSharedRateLimiter } from "./rate-limit";
import { fetchWithTimeout, getBreaker, withTimeout } from "./resilience";

/**
 * Image uploads to any S3-compatible bucket (AWS S3, MinIO, Cloudflare R2,
 * Supabase Storage, ...) via presigned PUT URLs.
 *
 * Flow: the client asks the API for a presigned URL, PUTs the file bytes
 * directly to the bucket, then stores the returned `publicUrl` (post
 * `imageUrl`, profile `image`/`bannerUrl`). File bytes never pass through
 * this server. See docs/uploads.md for setup, bucket CORS and examples.
 *
 * Configuration is read from `process.env` on every call (not through the
 * varlock `ENV` object) so uploads stay fully optional: without S3 config
 * the rest of the app works and only the upload procedure reports
 * "Image uploads are not configured".
 */

/** How long a presigned upload (PUT) URL stays valid, in seconds. */
export const UPLOAD_URL_EXPIRES_IN = 300;
/** How long a presigned download (GET) URL stays valid, in seconds. */
export const DOWNLOAD_URL_EXPIRES_IN = 3600;
/** Deadline for one S3 network operation (head/delete/list/health). */
export const S3_OPERATION_TIMEOUT_MS = 10_000;
/** Default per-image size cap when S3_UPLOAD_MAX_MB is unset/invalid. */
export const DEFAULT_UPLOAD_MAX_MB = 8;
/** Presigned uploads allowed per user per window (in-memory, per instance). */
export const UPLOAD_RATE_LIMIT = 30;
export const UPLOAD_RATE_WINDOW_MS = 10 * 60 * 1000;

/** Allowlisted image content types mapped to the extension used in the key. */
export const ALLOWED_IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

/** What an upload is for; drives the type allowlist and the size cap. */
export type UploadPurpose = "post" | "avatar" | "banner" | "chat" | "story" | "sticker";

/**
 * Chat attachments additionally allow video, audio (voice notes) and a
 * small set of document types. Still no SVG/HTML/executables: chat files
 * are served from the public bucket URL like every other upload.
 */
export const ALLOWED_CHAT_TYPES: Readonly<Record<string, string>> = {
  ...ALLOWED_IMAGE_TYPES,
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/zip": "zip",
};

/** Fixed per-purpose caps; post/avatar/banner use the configured cap. */
export const PURPOSE_MAX_BYTES: Readonly<Partial<Record<UploadPurpose, number>>> = {
  chat: 25 * 1024 * 1024,
  story: 8 * 1024 * 1024,
  sticker: 2 * 1024 * 1024,
};

/** Effective size cap for a purpose given the configured image cap. */
export function maxBytesForPurpose(purpose: UploadPurpose, configuredMaxBytes: number): number {
  return PURPOSE_MAX_BYTES[purpose] ?? configuredMaxBytes;
}

/** Stories additionally allow short video (Etap 3, Stories 2.0). */
export const ALLOWED_STORY_TYPES: Readonly<Record<string, string>> = {
  ...ALLOWED_IMAGE_TYPES,
  "video/mp4": "mp4",
  "video/webm": "webm",
};

/** Content-type allowlist for a purpose (chat/story are the extended ones). */
export function allowedTypesForPurpose(
  purpose: UploadPurpose | undefined,
): Readonly<Record<string, string>> {
  if (purpose === "chat") return ALLOWED_CHAT_TYPES;
  if (purpose === "story") return ALLOWED_STORY_TYPES;
  return ALLOWED_IMAGE_TYPES;
}

export type S3Config = {
  bucket: string;
  privateBucket?: string;
  /** Custom endpoint for S3-compatible storage; undefined means AWS S3. */
  endpoint?: string;
  /** S3_REGION, falling back to AWS_REGION. */
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Public base URL objects are read from (CDN / public bucket URL). */
  publicBase?: string;
  maxBytes: number;
  /** Explicit opt-in for credential-less setups (e.g. an AWS IAM role). */
  uploadsEnabled: boolean;
};

const clean = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const stripTrailingSlash = (value: string): string => value.replace(/\/+$/, "");

/** Parse S3 config from an env map. Pure; `env` defaults to process.env. */
export function readS3Config(env: Record<string, string | undefined> = process.env): S3Config {
  const maxMb = Number.parseFloat(env.S3_UPLOAD_MAX_MB ?? "");
  const privateBucket = clean(env.S3_PRIVATE_BUCKET);
  return {
    bucket: clean(env.S3_BUCKET) ?? "assets",
    ...(privateBucket ? { privateBucket } : {}),
    endpoint: clean(env.S3_ENDPOINT) ?? clean(env.AWS_ENDPOINT_URL_S3),
    region: clean(env.S3_REGION) ?? clean(env.AWS_REGION),
    accessKeyId: clean(env.AWS_ACCESS_KEY_ID),
    secretAccessKey: clean(env.AWS_SECRET_ACCESS_KEY),
    publicBase: clean(env.S3_PUBLIC_URL),
    maxBytes: Math.floor((Number.isFinite(maxMb) && maxMb > 0 ? maxMb : DEFAULT_UPLOAD_MAX_MB) * 1024 * 1024),
    uploadsEnabled: clean(env.S3_UPLOADS_ENABLED)?.toLowerCase() === "true",
  };
}

/**
 * Uploads count as configured when any of these holds:
 * - both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are set, or
 * - S3_ENDPOINT is set (S3-compatible storage; credentials may still come
 *   from the SDK default chain), or
 * - S3_UPLOADS_ENABLED=true (explicit opt-in, e.g. pure AWS with an IAM
 *   role and no keys in env — the SDK default credential chain applies).
 */
export function isS3Configured(config: S3Config): boolean {
  return Boolean((config.accessKeyId && config.secretAccessKey) || config.endpoint || config.uploadsEnabled);
}

export type UploadValidation =
  | { ok: true; ext: string }
  | { ok: false; code: "UNSUPPORTED_TYPE" | "TOO_LARGE" | "INVALID_SIZE" };

/**
 * Validate a declared upload against the content-type allowlist and the
 * size cap. The declared size is later bound into the presigned URL
 * (ContentLength is signed), so the bucket rejects a different body size.
 */
export function validateUpload(
  input: { contentType: string; size: number; purpose?: UploadPurpose },
  maxBytes: number,
): UploadValidation {
  const contentType = input.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = allowedTypesForPurpose(input.purpose)[contentType];
  if (!ext) return { ok: false, code: "UNSUPPORTED_TYPE" };
  if (!Number.isFinite(input.size) || input.size <= 0) return { ok: false, code: "INVALID_SIZE" };
  if (input.size > maxBytes) return { ok: false, code: "TOO_LARGE" };
  return { ok: true, ext };
}

/**
 * Object key for a user's upload: `uploads/<userId>/<uuid>.<ext>`.
 * The user id is sanitized to `[A-Za-z0-9_-]` so it can never escape its
 * prefix (no `../`, no slashes); the uuid makes keys unguessable and
 * collision-free, which is also why objects can be cached immutably.
 */
export function buildUploadKey(
  userId: string,
  ext: string,
  uuid: string = randomUUID(),
  purpose?: UploadPurpose,
): string {
  const safeUserId = userId.replace(/[^A-Za-z0-9_-]/g, "-");
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "");
  // RC1: chat attachments live under private/ so a bucket policy can
  // deny anonymous reads for exactly that prefix while post/avatar
  // media stays public. Reads go through presigned GETs only; the
  // publicUrl returned for a chat upload must never be stored/shared.
  const prefix = purpose === "chat" ? "private/uploads" : "uploads";
  return `${prefix}/${safeUserId}/${uuid}.${safeExt}`;
}

/**
 * Owner segment of an upload key (`uploads/<userId>/...`), or null for
 * keys this app did not mint. The segment is the sanitized user id from
 * buildUploadKey, so ownership of an object is provable from the key
 * alone — no upload registry row exists or is needed.
 */
export function uploadKeyOwner(key: string | null | undefined): string | null {
  if (!isSafeUploadKey(key)) return null;
  return key.replace(/^(?:private\/)?uploads\//, "").split("/")[0] ?? null;
}

/** True when `key` is an upload minted for exactly this user. */
export function isOwnUploadKey(key: string | null | undefined, userId: string): boolean {
  return uploadKeyOwner(key) === userId.replace(/[^A-Za-z0-9_-]/g, "-");
}

/** True for keys that must only ever be read via a presigned GET. */
export function isPrivateUploadKey(key: string | null | undefined): boolean {
  return typeof key === "string" && key.startsWith("private/uploads/");
}

/** Cache header bound into presigned PUTs of public (uuid-keyed) objects. */
export const PUBLIC_UPLOAD_CACHE_CONTROL = "public, max-age=31536000, immutable";
/**
 * Cache header for private objects: a presigned GET must not leave a
 * year-long public copy in shared caches / on disk after access ends.
 */
export const PRIVATE_UPLOAD_CACHE_CONTROL = "private, no-store";

export function cacheControlForKey(key: string): string {
  return isPrivateUploadKey(key) ? PRIVATE_UPLOAD_CACHE_CONTROL : PUBLIC_UPLOAD_CACHE_CONTROL;
}

/**
 * Extensions the app renders inline (<img>/<video>/<audio>). Everything
 * else (pdf/txt/zip, and any surprise extension) is served as an
 * attachment so uploaded content can never execute/render as a document
 * on the files domain.
 */
const INLINE_EXTENSIONS: ReadonlySet<string> = new Set([
  "jpg", "jpeg", "png", "webp", "gif", "avif", "mp4", "webm", "mp3", "ogg", "m4a",
]);

export function contentDispositionForKey(key: string): "attachment" | null {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  return INLINE_EXTENSIONS.has(ext) ? null : "attachment";
}

/**
 * Public read URL for an object key, in priority order:
 * 1. S3_PUBLIC_URL base (CDN or provider public URL): `<base>/<key>`
 * 2. custom endpoint, path-style (matches forcePathStyle): `<endpoint>/<bucket>/<key>`
 * 3. AWS virtual-hosted style: `https://<bucket>.s3.<region>.amazonaws.com/<key>`
 *    with region defaulting to us-east-1 when none is configured — set
 *    S3_REGION/AWS_REGION to the bucket's real region on AWS.
 */
export function buildPublicUrl(
  config: Pick<S3Config, "publicBase" | "endpoint" | "bucket" | "privateBucket" | "region">,
  key: string,
): string {
  const bucket = bucketForKey(config, key);
  if (config.publicBase && bucket === config.bucket) return `${stripTrailingSlash(config.publicBase)}/${key}`;
  if (config.endpoint) return `${stripTrailingSlash(config.endpoint)}/${bucket}/${key}`;
  return `https://${bucket}.s3.${config.region ?? "us-east-1"}.amazonaws.com/${key}`;
}

function bucketForKey(config: Pick<S3Config, "bucket" | "privateBucket">, key: string): string {
  return (key.startsWith("private/") ? config.privateBucket : undefined) ?? config.bucket;
}

/** Build an S3 client for a config. Path-style addressing, as per owner pattern. */
export function createS3Client(config: S3Config): S3Client {
  return new S3Client({
    forcePathStyle: true,
    // The SDK default (WHEN_SUPPORTED) bakes an empty-body CRC32 checksum
    // into presigned PutObject URLs, which makes the browser's real PUT
    // fail digest validation. Only send checksums when an operation
    // requires one.
    requestChecksumCalculation: "WHEN_REQUIRED",
    ...(config.endpoint ? { endpoint: config.endpoint } : {}),
    // Signing needs a region. With a custom endpoint and none configured,
    // fall back to us-east-1 (MinIO accepts any region; set S3_REGION=auto
    // for Cloudflare R2). Without an endpoint, leave it to the SDK chain.
    ...(config.region
      ? { region: config.region }
      : config.endpoint
        ? { region: "us-east-1" }
        : {}),
    // Without explicit keys the SDK default credential chain applies
    // (env, shared config, IAM role, ...).
    ...(config.accessKeyId && config.secretAccessKey
      ? { credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } }
      : {}),
  });
}

// Lazily created singleton, rebuilt only if the effective config changes
// (env is read per request, so this also picks up config without a restart
// in long-lived dev processes).
let cachedClient: { cacheKey: string; client: S3Client } | null = null;

export function getS3Client(config: S3Config): S3Client {
  const cacheKey = JSON.stringify([
    config.bucket,
    config.endpoint,
    config.region,
    config.accessKeyId,
    config.secretAccessKey,
  ]);
  if (!cachedClient || cachedClient.cacheKey !== cacheKey) {
    cachedClient = { cacheKey, client: createS3Client(config) };
  }
  return cachedClient.client;
}

export type S3BucketUsage = { objects: number; bytes: number; truncated: boolean };

/** One ListObjectsV2 page, injectable for tests. */
export type S3ListPage = (continuationToken: string | undefined) => Promise<{
  Contents?: Array<{ Size?: number }>;
  IsTruncated?: boolean;
  NextContinuationToken?: string;
}>;

/**
 * Bucket usage for the admin dashboard / monitoring tab, cached 60s
 * per bucket+endpoint. Listing is up to 5 sequential pages against a
 * remote bucket and dominated both endpoints (~1.7s) on every load;
 * object counts do not need to be fresher than a minute, and the two
 * tabs now share one listing instead of each paying for its own.
 * Failures are not cached (the next load retries), and concurrent
 * callers share the in-flight listing.
 */
const bucketUsageCache = new Map<
  string,
  { at: number; usage?: S3BucketUsage; pending?: Promise<S3BucketUsage> }
>();
export const S3_BUCKET_USAGE_TTL_MS = 60_000;

export async function listS3BucketUsage(
  config: S3Config,
  options: { now?: number; ttlMs?: number; listPage?: S3ListPage } = {},
): Promise<S3BucketUsage> {
  const key = `${config.endpoint ?? ""}|${config.bucket}`;
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? S3_BUCKET_USAGE_TTL_MS;
  const cached = bucketUsageCache.get(key);
  if (cached?.usage && now - cached.at < ttlMs) return cached.usage;
  if (cached?.pending) return cached.pending;

  const listPage: S3ListPage =
    options.listPage ??
    ((continuationToken) =>
      getBreaker("s3", { failureThreshold: 3, resetMs: 60_000 }).run(() =>
        withTimeout(
          getS3Client(config).send(
            new ListObjectsV2Command({
              Bucket: config.bucket,
              ContinuationToken: continuationToken,
              MaxKeys: 1000,
            }),
            { abortSignal: AbortSignal.timeout(S3_OPERATION_TIMEOUT_MS) },
          ),
          S3_OPERATION_TIMEOUT_MS,
          "s3 list",
        ),
      ));
  const pending = (async (): Promise<S3BucketUsage> => {
    let objects = 0;
    let bytes = 0;
    let truncated = false;
    let token: string | undefined;
    // Cap the listing (5k objects) so a huge bucket cannot stall the page.
    for (let page = 0; page < 5; page++) {
      const out = await listPage(token);
      for (const item of out.Contents ?? []) {
        objects++;
        bytes += item.Size ?? 0;
      }
      if (!out.IsTruncated) break;
      token = out.NextContinuationToken;
      if (page === 4) truncated = true;
    }
    return { objects, bytes, truncated };
  })();
  bucketUsageCache.set(key, { at: now, pending });
  try {
    const usage = await pending;
    bucketUsageCache.set(key, { at: Date.now(), usage });
    return usage;
  } catch (error) {
    bucketUsageCache.delete(key);
    throw error;
  }
}

/** Test hook: forget cached bucket usage. */
export function resetS3BucketUsageCacheForTests(): void {
  bucketUsageCache.clear();
}

/** Injectable signer so tests can capture the command instead of signing. */
export type PresignSigner = (
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand,
  expiresIn: number,
) => Promise<string>;

const defaultSigner: PresignSigner = (client, command, expiresIn) =>
  getSignedUrl(client, command, {
    expiresIn,
    // By default the presigner only signs host + content-length and drops
    // Content-Type/Cache-Control from the command entirely. Signing them
    // binds the upload to the validated type and the immutable cache
    // header — the client MUST send both headers verbatim on the PUT.
    signableHeaders: new Set(["content-type", "cache-control", "x-amz-checksum-sha256"]),
    // Keep a policy-required digest in the signed headers, not the URL.
    unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
  });

/**
 * Presigned PUT URL for one object. ContentType, ContentLength and
 * CacheControl are part of the signature: the bucket rejects an upload
 * whose type or exact byte size differs from what was validated here, and
 * the client must send `Content-Type` and the `cacheControl` returned by
 * createImageUpload verbatim on the PUT. Public objects are immutable
 * (uuid keys), hence the year-long public cache; private objects get
 * `private, no-store` so they never land in shared caches.
 */
export async function createPresignedUploadUrl(options: {
  config: S3Config;
  key: string;
  contentType: string;
  size: number;
  checksumSha256?: string;
  expiresIn?: number;
  client?: S3Client;
  sign?: PresignSigner;
}): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: bucketForKey(options.config, options.key),
    Key: options.key,
    ContentType: options.contentType,
    ContentLength: options.size,
    ...(options.checksumSha256 ? { ChecksumSHA256: options.checksumSha256 } : {}),
    CacheControl: cacheControlForKey(options.key),
  });
  return (options.sign ?? defaultSigner)(
    options.client ?? getS3Client(options.config),
    command,
    options.expiresIn ?? UPLOAD_URL_EXPIRES_IN,
  );
}

/**
 * Presigned GET URL for one object (1 hour). Private keys additionally
 * pin `Cache-Control: private, no-store` on the response (overriding
 * whatever the object was stored with, including legacy public/immutable
 * uploads), and non-inline types are forced to download as attachments.
 */
export async function createPresignedDownloadUrl(options: {
  config: S3Config;
  key: string;
  expiresIn?: number;
  client?: S3Client;
  sign?: PresignSigner;
}): Promise<string> {
  const disposition = contentDispositionForKey(options.key);
  const command = new GetObjectCommand({
    Bucket: bucketForKey(options.config, options.key),
    Key: options.key,
    ...(isPrivateUploadKey(options.key)
      ? { ResponseCacheControl: PRIVATE_UPLOAD_CACHE_CONTROL }
      : {}),
    ...(disposition ? { ResponseContentDisposition: disposition } : {}),
  });
  return (options.sign ?? defaultSigner)(
    options.client ?? getS3Client(options.config),
    command,
    options.expiresIn ?? DOWNLOAD_URL_EXPIRES_IN,
  );
}

/**
 * Only keys this app minted (`uploads/<user>/<uuid>.<ext>`) may ever be
 * deleted or presigned by the cleanup/private-attachment paths. Anything
 * else (external URLs, other prefixes, traversal) is refused.
 */
export function isSafeUploadKey(key: string | null | undefined): key is string {
  return (
    typeof key === "string" &&
    /^(?:private\/)?uploads\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.[a-z0-9]+$/.test(key)
  );
}

/**
 * Extract the object key from a stored public URL, when it points at our
 * bucket layout (`.../uploads/<user>/<file>`). Returns null for external
 * URLs so cleanup never touches objects we do not own.
 */
export function extractUploadKey(url: string | null | undefined): string | null {
  if (!url) return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  for (const marker of ["/private/uploads/", "/uploads/"]) {
    const index = pathname.indexOf(marker);
    if (index === -1) continue;
    const key = decodeURIComponent(pathname.slice(index + 1));
    if (isSafeUploadKey(key)) return key;
  }
  return null;
}

/** Injectable deleter so tests can capture the command instead of calling S3. */
export type ObjectDeleter = (client: S3Client, command: DeleteObjectCommand) => Promise<unknown>;

/**
 * Delete one object. Refuses unsafe keys (returns false, no S3 call) and
 * reports "not configured" the same way, so cleanup jobs can log and move
 * on instead of retrying forever on a bucket that does not exist.
 */
export async function deleteObject(options: {
  config?: S3Config;
  key: string;
  client?: S3Client;
  send?: ObjectDeleter;
}): Promise<boolean> {
  const config = options.config ?? readS3Config();
  if (!isSafeUploadKey(options.key) || !isS3Configured(config)) return false;
  const command = new DeleteObjectCommand({ Bucket: bucketForKey(config, options.key), Key: options.key });
  const client = options.client ?? getS3Client(config);
  if (options.send) {
    await options.send(client, command);
    return true;
  }
  // Bounded + circuit-broken: a dead bucket fails the GC job fast so it
  // retries with backoff instead of hanging the worker tick.
  await getBreaker("s3", { failureThreshold: 3, resetMs: 60_000 }).run(() =>
    withTimeout(
      client.send(command, { abortSignal: AbortSignal.timeout(S3_OPERATION_TIMEOUT_MS) }),
      S3_OPERATION_TIMEOUT_MS,
      "s3 delete",
    ),
  );
  return true;
}

/**
 * Batch presigned GET URLs for private chat attachments (TTL 1h).
 * Unsafe/unconfigured keys are simply absent from the result map; the
 * caller falls back to the legacy mediaUrl for those messages.
 */
export async function createPresignedDownloadUrls(
  keys: readonly string[],
  deps?: { config?: S3Config; client?: S3Client; sign?: PresignSigner; expiresIn?: number },
): Promise<Map<string, string>> {
  const config = deps?.config ?? readS3Config();
  const result = new Map<string, string>();
  if (!isS3Configured(config)) return result;
  const unique = [...new Set(keys.filter(isSafeUploadKey))];
  await Promise.all(
    unique.map(async (key) => {
      try {
        result.set(
          key,
          await createPresignedDownloadUrl({
            config,
            key,
            client: deps?.client,
            sign: deps?.sign,
            expiresIn: deps?.expiresIn ?? DOWNLOAD_URL_EXPIRES_IN,
          }),
        );
      } catch {
        // One bad key must not break the whole message page.
      }
    }),
  );
  return result;
}

export type RateLimiter = {
  /** Record a hit for `key`; false when the window is exhausted. */
  check: (key: string) => boolean | Promise<boolean>;
};

/**
 * Sliding-window rate limiter, in-memory per instance. Kept for tests
 * and as the fallback shape; production uploads use the Redis-shared
 * limiter below (RC1, lib/rate-limit.ts).
 */
export function createRateLimiter(options?: {
  limit?: number;
  windowMs?: number;
  now?: () => number;
}): RateLimiter {
  const limit = options?.limit ?? UPLOAD_RATE_LIMIT;
  const windowMs = options?.windowMs ?? UPLOAD_RATE_WINDOW_MS;
  const now = options?.now ?? Date.now;
  const hits = new Map<string, number[]>();

  return {
    check(key) {
      const at = now();
      const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(at);
      hits.set(key, recent);
      return true;
    },
  };
}

/**
 * Shared limiter for presigned uploads (30 per user per 10 minutes):
 * counted in Redis when REDIS_URL is set (same budget on every
 * instance), in-memory fallback while Redis is down/unconfigured.
 */
const sharedUploadLimiter = createSharedRateLimiter({
  name: "upload",
  limit: UPLOAD_RATE_LIMIT,
  windowMs: UPLOAD_RATE_WINDOW_MS,
});
export const uploadRateLimiter: RateLimiter = {
  check: (key) => sharedUploadLimiter.allow(key),
};

/**
 * Cleanup requests for abandoned uploads share the upload budget shape
 * (30 per user per 10 minutes): enough for an editor session discarding
 * drafts, too little to use the endpoint as a deletion oracle.
 */
const sharedUploadDeleteLimiter = createSharedRateLimiter({
  name: "upload-delete",
  limit: UPLOAD_RATE_LIMIT,
  windowMs: UPLOAD_RATE_WINDOW_MS,
});
export const uploadDeleteRateLimiter: RateLimiter = {
  check: (key) => sharedUploadDeleteLimiter.allow(key),
};

export type UploadErrorCode = "NOT_CONFIGURED" | "UNSUPPORTED_TYPE" | "TOO_LARGE" | "INVALID_SIZE" | "RATE_LIMITED" | "CONTENT_POLICY" | "CHECKSUM_REQUIRED" | "POLICY_UNAVAILABLE";

export class UploadError extends Error {
  readonly code: UploadErrorCode;
  constructor(code: UploadErrorCode) {
    super(code);
    this.name = "UploadError";
    this.code = code;
  }
}

export type PresignedUpload = {
  uploadUrl: string;
  /** Empty for private (chat) uploads: there is no public URL to store. */
  publicUrl: string;
  key: string;
  expiresIn: number;
  /** Cache-Control header the client must send verbatim on the PUT. */
  cacheControl: string;
};

/**
 * Full presign flow used by the tRPC router: config check, validation,
 * per-user rate limit, key generation, signing. Throws UploadError with a
 * stable code; the router maps codes to user-facing messages.
 * `purpose` selects the allowlist and cap: chat allows video/audio/files
 * up to 25 MiB, story images up to 8 MiB, post/avatar/banner keep the
 * configured image cap (S3_UPLOAD_MAX_MB, default 8 MiB). Key layout is
 * shared across purposes.
 */
export async function createImageUpload(
  input: { userId: string; contentType: string; size: number; purpose: UploadPurpose; sha256?: string },
  deps?: { config?: S3Config; rateLimiter?: RateLimiter; client?: S3Client; sign?: PresignSigner; blockedHashes?: string },
): Promise<PresignedUpload> {
  const config = deps?.config ?? readS3Config();
  if (!isS3Configured(config)) throw new UploadError("NOT_CONFIGURED");

  const validation = validateUpload(input, maxBytesForPurpose(input.purpose, config.maxBytes));
  if (!validation.ok) throw new UploadError(validation.code);

  // Direct PUT bytes never reach this server. When the operator supplies
  // known-bad hashes, require a digest of the final bytes and bind it into
  // the signature so a client cannot claim one file and upload another.
  // Never send the list to a client, persist the digest, or log file names.
  const blocked = (deps?.blockedHashes ?? process.env.MODERATION_BLOCKED_SHA256)?.trim();
  if (blocked && !input.sha256) throw new UploadError("CHECKSUM_REQUIRED");
  if (!(await (deps?.rateLimiter ?? uploadRateLimiter).check(input.userId))) {
    throw new UploadError("RATE_LIMITED");
  }
  let checksumSha256: string | undefined;
  if (blocked) {
    const hashes = blocked.toLowerCase().split(/[\s,]+/);
    if (!hashes.every((hash) => /^[a-f0-9]{64}$/.test(hash))) throw new UploadError("POLICY_UNAVAILABLE");
    const digest = input.sha256?.toLowerCase();
    if (!digest || !/^[a-f0-9]{64}$/.test(digest)) throw new UploadError("CHECKSUM_REQUIRED");
    if (hashes.includes(digest)) throw new UploadError("CONTENT_POLICY");
    checksumSha256 = Buffer.from(digest, "hex").toString("base64");
  }

  const key = buildUploadKey(input.userId, validation.ext, undefined, input.purpose);
  const uploadUrl = await createPresignedUploadUrl({
    config,
    key,
    // Sign the normalized content type the client must send on the PUT.
    contentType: input.contentType.split(";")[0]?.trim().toLowerCase() ?? input.contentType,
    size: input.size,
    checksumSha256,
    client: deps?.client,
    sign: deps?.sign,
  });

  return {
    uploadUrl,
    // Never hand out a public URL for a private object: a caller that
    // stores whatever it gets (the time-capsule bug) must end up with
    // nothing shareable, only the key.
    publicUrl: isPrivateUploadKey(key) ? "" : buildPublicUrl(config, key),
    key,
    expiresIn: UPLOAD_URL_EXPIRES_IN,
    cacheControl: cacheControlForKey(key),
  };
}

/* ------------------------------------------------------------------ */
/* Bucket health / doctor (RC1)                                        */
/* ------------------------------------------------------------------ */

export type S3Health = {
  configured: boolean;
  status: "ok" | "error" | "not_configured";
  bucket: string;
  /** Signed HeadBucket with the configured credentials. */
  headBucket: "ok" | "error" | "skipped";
  /** Local presign of a GET URL parses and carries a signature. */
  presign: "ok" | "error" | "skipped";
  /** PUT+DELETE of a healthcheck object; only when explicitly enabled. */
  writeTest: "ok" | "error" | "skipped";
  /**
   * Whether the private/ prefix answers anonymous reads: "exposed" is a
   * misconfiguration (private chat attachments would be public),
   * "private" is correct, "unknown" when the write probe did not run.
   */
  privatePrefix: "private" | "exposed" | "unknown";
  latencyMs: number | null;
  errorCode: string | null;
};

type S3Sender = (client: S3Client, command: unknown) => Promise<unknown>;

const defaultS3Send: S3Sender = (client, command) =>
  client.send(command as never, { abortSignal: AbortSignal.timeout(S3_OPERATION_TIMEOUT_MS) });

/**
 * Doctor probe for the bucket. Read-only by default: signed HeadBucket
 * (proves endpoint + credentials + bucket, unlike the old anonymous
 * HEAD) and a local presign sanity check. The write probe
 * (PUT/DELETE `private/healthcheck/<uuid>.txt`, then an anonymous HEAD
 * of its public URL) runs only with S3_HEALTHCHECK_WRITE=true or
 * `write: true`, and always cleans its object up. Never throws.
 */
export async function checkS3Health(
  deps: {
    config?: S3Config;
    env?: Record<string, string | undefined>;
    client?: S3Client;
    send?: S3Sender;
    sign?: PresignSigner;
    fetchFn?: typeof fetch;
    write?: boolean;
  } = {},
): Promise<S3Health> {
  const config = deps.config ?? readS3Config(deps.env);
  const health: S3Health = {
    configured: isS3Configured(config),
    status: "not_configured",
    bucket: config.bucket,
    headBucket: "skipped",
    presign: "skipped",
    writeTest: "skipped",
    privatePrefix: "unknown",
    latencyMs: null,
    errorCode: null,
  };
  if (!health.configured) return health;
  const client = deps.client ?? getS3Client(config);
  const send = deps.send ?? defaultS3Send;
  const started = Date.now();
  const fail = (error: unknown) => {
    health.status = "error";
    const code = (error as { name?: string; code?: string })?.name ?? (error as { code?: string })?.code;
    health.errorCode = typeof code === "string" ? code.slice(0, 80) : "S3_ERROR";
  };

  try {
    await getBreaker("s3", { failureThreshold: 3, resetMs: 60_000 }).run(() =>
      withTimeout(send(client, new HeadBucketCommand({ Bucket: config.bucket })), S3_OPERATION_TIMEOUT_MS, "s3 head bucket"),
    );
    health.headBucket = "ok";
  } catch (error) {
    health.headBucket = "error";
    fail(error);
    health.latencyMs = Date.now() - started;
    return health;
  }

  try {
    const url = await createPresignedDownloadUrl({
      config,
      key: "private/healthcheck/probe.txt",
      client,
      sign: deps.sign,
      expiresIn: 60,
    });
    const parsed = new URL(url);
    const signed =
      parsed.searchParams.has("X-Amz-Signature") || parsed.searchParams.has("Signature");
    health.presign = signed ? "ok" : "error";
    if (!signed) fail(new Error("presign produced an unsigned URL"));
  } catch (error) {
    health.presign = "error";
    fail(error);
  }

  const writeEnabled =
    deps.write ?? (deps.env ?? process.env).S3_HEALTHCHECK_WRITE?.trim().toLowerCase() === "true";
  if (writeEnabled && health.presign === "ok") {
    const key = `private/healthcheck/${randomUUID()}.txt`;
    try {
      await withTimeout(
        send(
          client,
          new PutObjectCommand({
            Bucket: bucketForKey(config, key),
            Key: key,
            Body: "incommon healthcheck",
            ContentType: "text/plain",
          }),
        ),
        S3_OPERATION_TIMEOUT_MS,
        "s3 healthcheck put",
      );
      health.writeTest = "ok";
      // Anonymous read of a private/ object must NOT succeed.
      try {
        const response = await fetchWithTimeout(
          deps.fetchFn ?? fetch,
          buildPublicUrl(config, key),
          { method: "HEAD" },
          5_000,
        );
        health.privatePrefix = response.status === 200 ? "exposed" : "private";
        if (health.privatePrefix === "exposed") {
          health.status = "error";
          health.errorCode = "PRIVATE_PREFIX_PUBLIC_READ";
        }
      } catch {
        health.privatePrefix = "unknown";
      }
    } catch (error) {
      health.writeTest = "error";
      fail(error);
    } finally {
      await withTimeout(
        send(client, new DeleteObjectCommand({ Bucket: bucketForKey(config, key), Key: key })),
        S3_OPERATION_TIMEOUT_MS,
        "s3 healthcheck delete",
      ).catch(() => undefined);
    }
  }

  health.latencyMs = Date.now() - started;
  if (health.status !== "error") health.status = "ok";
  return health;
}
