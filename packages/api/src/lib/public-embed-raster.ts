import { createHash } from "node:crypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { buildPublicUrl, getS3Client, isOwnUploadKey, isSafeUploadKey, isS3Configured, readS3Config, type S3Config } from "./s3";

export type PublicRasterKind = "avatar" | "post";
export type PublicRasterInput = { url: string | null; ownerId: string; kind: PublicRasterKind };
type Body = AsyncIterable<Uint8Array> & { destroy?: () => unknown };
type PublicObject = { body?: Body; contentLength?: number; contentType?: string };
type PublicObjectReader = (config: S3Config, key: string, signal: AbortSignal) => Promise<PublicObject>;

const AVATAR_BYTES = 4 * 1024 * 1024;
const POST_BYTES = 6 * 1024 * 1024;
const MAX_INPUT_PIXELS = 16_000_000;
const READ_TIMEOUT_MS = 2500;
const MAX_ACTIVE_READS = 3;
let activeRasterReads = 0;

/** Strict exact match to the trusted configured public origin/bucket layout;
 * the user-provided URL is never itself fetched. No private prefix, URL
 * credentials, query, fragments, ambiguous paths or non-owned object keys. */
export function publicEmbedRasterKey(input: PublicRasterInput, config: S3Config): string | null {
  const { url, ownerId } = input;
  if (!url || url.length > 2000 || !/^[A-Za-z0-9_-]+$/.test(ownerId) ||
      /[\p{Cc}\p{Bidi_Control}]/u.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    const match = /\/(uploads\/[A-Za-z0-9_-]+\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpg|jpeg|png|webp))$/.exec(parsed.pathname);
    if (!match) return null;
    const key = match[1]!;
    if (!isSafeUploadKey(key) || !isOwnUploadKey(key, ownerId) || url !== buildPublicUrl(config, key)) return null;
    return key;
  } catch { return null; }
}

const readObject: PublicObjectReader = async (config, key, signal) => {
  const object = await getS3Client(config).send(new GetObjectCommand({ Bucket: config.bucket, Key: key }), { abortSignal: signal });
  return { body: object.Body as Body, contentLength: object.ContentLength, contentType: object.ContentType };
};

function allowedMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return { mime: "image/png", format: "png" };
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return { mime: "image/jpeg", format: "jpeg" };
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mime: "image/webp", format: "webp" };
  }
  return null;
}

function allowedHash(bytes: Buffer, denied: string | undefined) {
  if (!denied?.trim()) return true;
  const hashes = denied.trim().toLowerCase().split(/[\s,]+/);
  return hashes.every(hash => /^[a-f0-9]{64}$/.test(hash)) &&
    !hashes.includes(createHash("sha256").update(bytes).digest("hex"));
}

/** Load one static, bounded first-party raster with no source URL in output.
 * Malformed, stale, unsupported, oversized, blocked and unavailable media
 * all degrade to a text/monogram card. This is not content classification. */
export async function loadPublicEmbedRaster(input: PublicRasterInput, options: {
  config?: S3Config; read?: PublicObjectReader; deniedHashes?: string;
} = {}): Promise<Buffer | null> {
  const config = options.config ?? readS3Config();
  if (!isS3Configured(config)) return null;
  const key = publicEmbedRasterKey(input, config);
  // Never queue anonymous crawlers behind image work: a saturated process
  // immediately falls back to a monogram/text card.
  if (!key || activeRasterReads >= MAX_ACTIVE_READS) return null;
  activeRasterReads++;
  const cap = input.kind === "avatar" ? AVATAR_BYTES : POST_BYTES;
  const denied = options.deniedHashes ?? process.env.MODERATION_BLOCKED_SHA256;
  const controller = new AbortController();
  let body: Body | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Bound both the initial object request and body read. Abort and destroy
  // the stream on every failure, including incorrect declared length.
  const read = async () => {
    const object = await (options.read ?? readObject)(config, key, controller.signal);
    body = object.body;
    if (controller.signal.aborted) { body?.destroy?.(); return null; }
    if (!body || typeof body[Symbol.asyncIterator] !== "function" ||
        !Number.isSafeInteger(object.contentLength) || object.contentLength! <= 0 || object.contentLength! > cap) return null;
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of body) {
      if (!(chunk instanceof Uint8Array)) return null;
      length += chunk.byteLength;
      if (controller.signal.aborted || length > cap || length > object.contentLength!) return null;
      chunks.push(Buffer.from(chunk));
    }
    if (length !== object.contentLength) return null;
    const bytes = Buffer.concat(chunks, length);
    const signature = allowedMime(bytes);
    if (!signature || object.contentType !== signature.mime || !allowedHash(bytes, denied)) return null;
    const extension = key.split(".").at(-1);
    if (signature.format === "jpeg" ? !["jpg", "jpeg"].includes(extension ?? "") : extension !== signature.format) return null;
    return { bytes, signature };
  };
  try {
    const result = await Promise.race([read(), new Promise<null>(resolve => {
      timer = setTimeout(() => { controller.abort(); body?.destroy?.(); resolve(null); }, READ_TIMEOUT_MS);
    })]);
    if (!result) return null;
    if (timer) { clearTimeout(timer); timer = undefined; }
    const pipeline = sharp(result.bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: "error", sequentialRead: true }).timeout({ seconds: 2 });
    const metadata = await pipeline.metadata();
    if (metadata.format !== result.signature.format || (metadata.pages ?? 1) !== 1 ||
        !metadata.width || !metadata.height || metadata.width * metadata.height > MAX_INPUT_PIXELS) return null;
    const output = await pipeline.rotate().resize(input.kind === "avatar" ? 256 : 850, input.kind === "avatar" ? 256 : 560,
      { fit: input.kind === "avatar" ? "cover" : "inside", withoutEnlargement: true }).png().toBuffer();
    return output.length <= (input.kind === "avatar" ? 512 * 1024 : 2 * 1024 * 1024) && allowedHash(output, denied) ? output : null;
  } catch { return null; }
  finally {
    try { if (timer) clearTimeout(timer); controller.abort(); body?.destroy?.(); }
    finally { activeRasterReads--; }
  }
}
