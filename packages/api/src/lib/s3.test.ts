import assert from "node:assert/strict";
import { test } from "node:test";

import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

import {
  buildPublicUrl,
  buildUploadKey,
  createImageUpload,
  createPresignedUploadUrl,
  createPresignedDownloadUrl,
  createPresignedDownloadUrls,
  deleteObject,
  extractUploadKey,
  isSafeUploadKey,
  createRateLimiter,
  isS3Configured,
  listS3BucketUsage,
  resetS3BucketUsageCacheForTests,
  readS3Config,
  UploadError,
  validateUpload,
  type PresignSigner,
  type S3Config,
} from "./s3";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/s3.test.ts
// (packages/api has no test runner of its own; no real S3 is contacted —
// signing is local crypto and the signer is faked where noted.)

const baseConfig: S3Config = {
  bucket: "assets",
  maxBytes: 8 * 1024 * 1024,
  uploadsEnabled: false,
};

const configured: S3Config = {
  ...baseConfig,
  endpoint: "http://localhost:9000",
  region: "us-east-1",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
};

test("validateUpload accepts every allowlisted type and maps extensions", () => {
  const cases: Array<[string, string]> = [
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
    ["image/gif", "gif"],
    ["image/avif", "avif"],
  ];
  for (const [contentType, ext] of cases) {
    assert.deepEqual(validateUpload({ contentType, size: 1024 }, baseConfig.maxBytes), { ok: true, ext });
  }
  // Case and parameters are normalized.
  assert.deepEqual(validateUpload({ contentType: "Image/PNG; charset=binary", size: 1 }, 10), {
    ok: true,
    ext: "png",
  });
});

test("validateUpload rejects unsupported types, oversize and invalid sizes", () => {
  assert.deepEqual(validateUpload({ contentType: "image/svg+xml", size: 10 }, 100), {
    ok: false,
    code: "UNSUPPORTED_TYPE",
  });
  assert.deepEqual(validateUpload({ contentType: "application/pdf", size: 10 }, 100), {
    ok: false,
    code: "UNSUPPORTED_TYPE",
  });
  assert.deepEqual(validateUpload({ contentType: "image/png", size: 101 }, 100), {
    ok: false,
    code: "TOO_LARGE",
  });
  assert.deepEqual(validateUpload({ contentType: "image/png", size: 100 }, 100), { ok: true, ext: "png" });
  for (const size of [0, -1, Number.NaN]) {
    assert.deepEqual(validateUpload({ contentType: "image/png", size }, 100), {
      ok: false,
      code: "INVALID_SIZE",
    });
  }
});

test("buildUploadKey format and user-id sanitization", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(buildUploadKey("user_1-abc", "jpg", uuid), `uploads/user_1-abc/${uuid}.jpg`);
  // Path traversal / separators can never escape the uploads/<userId>/ prefix.
  assert.equal(buildUploadKey("../../etc/passwd", "png", uuid), `uploads/------etc-passwd/${uuid}.png`);
  assert.match(buildUploadKey("u1", "webp"), /^uploads\/u1\/[0-9a-f-]{36}\.webp$/);
});

test("buildPublicUrl: public base, endpoint path-style, AWS virtual-hosted", () => {
  const key = "uploads/u1/file.jpg";
  assert.equal(
    buildPublicUrl({ ...baseConfig, publicBase: "https://cdn.example.com/", endpoint: "http://localhost:9000" }, key),
    `https://cdn.example.com/${key}`,
  );
  assert.equal(
    buildPublicUrl({ ...baseConfig, endpoint: "http://localhost:9000/" }, key),
    `http://localhost:9000/assets/${key}`,
  );
  assert.equal(
    buildPublicUrl({ ...baseConfig, region: "eu-central-1" }, key),
    `https://assets.s3.eu-central-1.amazonaws.com/${key}`,
  );
  // No region configured: documented us-east-1 default.
  assert.equal(buildPublicUrl(baseConfig, key), `https://assets.s3.us-east-1.amazonaws.com/${key}`);
});

test("readS3Config defaults, fallbacks and invalid values", () => {
  assert.deepEqual(readS3Config({}), {
    bucket: "assets",
    endpoint: undefined,
    region: undefined,
    accessKeyId: undefined,
    secretAccessKey: undefined,
    publicBase: undefined,
    maxBytes: 8 * 1024 * 1024,
    uploadsEnabled: false,
  });
  const config = readS3Config({
    S3_BUCKET: " media ",
    AWS_REGION: "eu-west-1",
    S3_UPLOAD_MAX_MB: "2.5",
    S3_UPLOADS_ENABLED: "TRUE",
    S3_ENDPOINT: "  ",
  });
  assert.equal(config.bucket, "media");
  assert.equal(config.region, "eu-west-1");
  assert.equal(config.maxBytes, Math.floor(2.5 * 1024 * 1024));
  assert.equal(config.uploadsEnabled, true);
  assert.equal(config.endpoint, undefined);
  // S3_REGION wins over AWS_REGION; garbage max size falls back to 8 MB.
  assert.equal(readS3Config({ S3_REGION: "a", AWS_REGION: "b" }).region, "a");
  assert.equal(readS3Config({ S3_UPLOAD_MAX_MB: "lots" }).maxBytes, 8 * 1024 * 1024);
  assert.equal(readS3Config({ S3_UPLOAD_MAX_MB: "-3" }).maxBytes, 8 * 1024 * 1024);
});

test("isS3Configured matrix", () => {
  assert.equal(isS3Configured(baseConfig), false);
  assert.equal(isS3Configured({ ...baseConfig, accessKeyId: "k" }), false);
  assert.equal(isS3Configured({ ...baseConfig, secretAccessKey: "s" }), false);
  assert.equal(isS3Configured({ ...baseConfig, accessKeyId: "k", secretAccessKey: "s" }), true);
  assert.equal(isS3Configured({ ...baseConfig, endpoint: "http://localhost:9000" }), true);
  assert.equal(isS3Configured({ ...baseConfig, uploadsEnabled: true }), true);
  assert.equal(isS3Configured({ ...baseConfig, region: "eu-central-1" }), false);
});

test("createImageUpload without config throws NOT_CONFIGURED", async () => {
  await assert.rejects(
    createImageUpload(
      { userId: "u1", contentType: "image/png", size: 10, purpose: "post" },
      { config: baseConfig, rateLimiter: createRateLimiter() },
    ),
    (error: unknown) => error instanceof UploadError && error.code === "NOT_CONFIGURED",
  );
});

test("createImageUpload validates type and size before signing", async () => {
  const deps = { config: configured, rateLimiter: createRateLimiter() };
  await assert.rejects(
    createImageUpload({ userId: "u1", contentType: "image/svg+xml", size: 10, purpose: "avatar" }, deps),
    (error: unknown) => error instanceof UploadError && error.code === "UNSUPPORTED_TYPE",
  );
  await assert.rejects(
    createImageUpload(
      { userId: "u1", contentType: "image/png", size: configured.maxBytes + 1, purpose: "banner" },
      deps,
    ),
    (error: unknown) => error instanceof UploadError && error.code === "TOO_LARGE",
  );
});

test("createImageUpload signs a PutObject with type, exact size and immutable cache", async () => {
  let captured: { command: unknown; expiresIn: number } | null = null;
  const sign: PresignSigner = async (_client, command, expiresIn) => {
    captured = { command, expiresIn };
    return "https://signed.example/upload";
  };
  const result = await createImageUpload(
    { userId: "u1", contentType: "image/webp", size: 4242, purpose: "post" },
    { config: configured, rateLimiter: createRateLimiter(), sign },
  );

  assert.equal(result.uploadUrl, "https://signed.example/upload");
  assert.equal(result.expiresIn, 300);
  assert.match(result.key, /^uploads\/u1\/[0-9a-f-]{36}\.webp$/);
  assert.equal(result.publicUrl, `http://localhost:9000/assets/${result.key}`);

  assert.ok(captured);
  const { command, expiresIn } = captured as { command: unknown; expiresIn: number };
  assert.ok(command instanceof PutObjectCommand);
  assert.equal(expiresIn, 300);
  assert.deepEqual(command.input, {
    Bucket: "assets",
    Key: result.key,
    ContentType: "image/webp",
    ContentLength: 4242,
    CacheControl: "public, max-age=31536000, immutable",
  });
});

test("presigned uploads expose the signing identifier but never the secret", async () => {
  const result = await createImageUpload(
    { userId: "u1", contentType: "image/png", size: 12, purpose: "chat" },
    { config: configured, rateLimiter: createRateLimiter() },
  );
  const url = new URL(result.uploadUrl);
  assert.equal(url.searchParams.get("X-Amz-Credential")?.split("/")[0], configured.accessKeyId);
  assert.equal(url.searchParams.get("X-Amz-Expires"), String(result.expiresIn));
  assert.ok(url.searchParams.get("X-Amz-Signature"));
  assert.ok(!JSON.stringify(result).includes(configured.secretAccessKey!));
});

test("rate limiter: sliding window per user", () => {
  let now = 1_000_000;
  const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => now });
  assert.equal(limiter.check("u1"), true);
  assert.equal(limiter.check("u1"), true);
  assert.equal(limiter.check("u1"), true);
  assert.equal(limiter.check("u1"), false);
  assert.equal(limiter.check("u2"), true); // other users unaffected
  now += 60_001; // window slides past the first hits
  assert.equal(limiter.check("u1"), true);
});

test("createImageUpload enforces the per-user rate limit", async () => {
  const sign: PresignSigner = async () => "https://signed.example/upload";
  const deps = { config: configured, rateLimiter: createRateLimiter({ limit: 2, windowMs: 60_000 }), sign };
  const input = { userId: "u1", contentType: "image/png", size: 10, purpose: "post" } as const;
  await createImageUpload(input, deps);
  await createImageUpload(input, deps);
  await assert.rejects(
    createImageUpload(input, deps),
    (error: unknown) => error instanceof UploadError && error.code === "RATE_LIMITED",
  );
});

test("createPresignedDownloadUrl signs a GetObject for one hour", async () => {
  let captured: { command: unknown; expiresIn: number } | null = null;
  const sign: PresignSigner = async (_client, command, expiresIn) => {
    captured = { command, expiresIn };
    return "https://signed.example/download";
  };
  const url = await createPresignedDownloadUrl({ config: configured, key: "uploads/u1/a.jpg", sign });
  assert.equal(url, "https://signed.example/download");
  assert.ok(captured);
  const { command, expiresIn } = captured as { command: unknown; expiresIn: number };
  assert.ok(command instanceof GetObjectCommand);
  assert.deepEqual(command.input, { Bucket: "assets", Key: "uploads/u1/a.jpg" });
  assert.equal(expiresIn, 3600);
});

test("real presigning works offline and binds content-length/type into the signature", async () => {
  const result = await createImageUpload(
    { userId: "u1", contentType: "image/jpeg", size: 12345, purpose: "avatar" },
    { config: configured, rateLimiter: createRateLimiter() },
  );
  const url = new URL(result.uploadUrl);
  assert.equal(url.origin, "http://localhost:9000");
  assert.equal(url.pathname, `/assets/${result.key}`);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.ok(url.searchParams.get("X-Amz-Signature"));
  const signedHeaders = url.searchParams.get("X-Amz-SignedHeaders") ?? "";
  assert.ok(signedHeaders.includes("content-length"), signedHeaders);
  assert.ok(signedHeaders.includes("content-type"), signedHeaders);
  assert.ok(signedHeaders.includes("cache-control"), signedHeaders);
  // No empty-body CRC32 checksum baked into the URL (would break the PUT).
  assert.equal(url.searchParams.get("x-amz-checksum-crc32"), null);
  assert.equal(url.searchParams.get("x-amz-sdk-checksum-algorithm"), null);
});

test("chat purpose allows video/audio/files up to 25 MiB, story images up to 8 MiB", async () => {
  const sign: PresignSigner = async () => "https://signed.example/upload";
  const deps = { config: configured, rateLimiter: createRateLimiter({ limit: 100 }), sign };
  const chat = await createImageUpload(
    { userId: "u1", contentType: "video/mp4", size: 20 * 1024 * 1024, purpose: "chat" },
    deps,
  );
  assert.match(chat.key, /\.mp4$/);
  for (const [contentType, ext] of [
    ["video/webm", "webm"],
    ["audio/webm", "webm"],
    ["audio/mpeg", "mp3"],
    ["audio/ogg", "ogg"],
    ["application/pdf", "pdf"],
    ["text/plain", "txt"],
    ["application/zip", "zip"],
  ] as const) {
    assert.deepEqual(validateUpload({ contentType, size: 10, purpose: "chat" }, 25 * 1024 * 1024), {
      ok: true,
      ext,
    });
    // The same types stay rejected for image purposes.
    assert.deepEqual(validateUpload({ contentType, size: 10, purpose: "post" }, 25 * 1024 * 1024), {
      ok: false,
      code: "UNSUPPORTED_TYPE",
    });
  }
  await assert.rejects(
    createImageUpload({ userId: "u1", contentType: "video/mp4", size: 25 * 1024 * 1024 + 1, purpose: "chat" }, deps),
    (error: unknown) => error instanceof UploadError && error.code === "TOO_LARGE",
  );
  await assert.rejects(
    createImageUpload({ userId: "u1", contentType: "image/png", size: 8 * 1024 * 1024 + 1, purpose: "story" }, deps),
    (error: unknown) => error instanceof UploadError && error.code === "TOO_LARGE",
  );
  const story = await createImageUpload(
    { userId: "u1", contentType: "image/png", size: 8 * 1024 * 1024, purpose: "story" },
    deps,
  );
  assert.match(story.key, /\.png$/);
});

// --- Etap 1: private attachments + cleanup helpers ---

test("isSafeUploadKey only accepts minted upload keys", () => {
  assert.equal(isSafeUploadKey("uploads/user-1/abc-123.png"), true);
  assert.equal(isSafeUploadKey("uploads/user-1/../secret.png"), false);
  assert.equal(isSafeUploadKey("other/user-1/abc.png"), false);
  assert.equal(isSafeUploadKey("https://example.com/uploads/u/a.png"), false);
  assert.equal(isSafeUploadKey(null), false);
});

test("extractUploadKey pulls our key out of a public URL only", () => {
  assert.equal(
    extractUploadKey("https://cdn.example.com/assets/uploads/u1/abc.png"),
    "uploads/u1/abc.png",
  );
  assert.equal(extractUploadKey("https://example.com/photo.png"), null);
  assert.equal(extractUploadKey("not a url"), null);
  assert.equal(extractUploadKey(null), null);
});

test("deleteObject refuses unsafe keys and unconfigured buckets", async () => {
  let calls = 0;
  const send = async () => {
    calls += 1;
  };
  assert.equal(await deleteObject({ config: configured, key: "../etc/passwd", send }), false);
  assert.equal(
    await deleteObject({ config: baseConfig, key: "uploads/u1/abc.png", send }),
    false,
  );
  assert.equal(calls, 0);
  assert.equal(await deleteObject({ config: configured, key: "uploads/u1/abc.png", send }), true);
  assert.equal(calls, 1);
});

test("batch presigned GET skips unsafe keys and dedupes", async () => {
  const sign: PresignSigner = async (_client, command) =>
    `signed:${(command as GetObjectCommand).input.Key}`;
  const urls = await createPresignedDownloadUrls(
    ["uploads/u1/a.png", "uploads/u1/a.png", "evil/key.png"],
    { config: configured, sign },
  );
  assert.deepEqual([...urls.entries()], [["uploads/u1/a.png", "signed:uploads/u1/a.png"]]);
  const none = await createPresignedDownloadUrls(["uploads/u1/a.png"], { config: baseConfig, sign });
  assert.equal(none.size, 0);
});

test("private uploads use the private bucket for signing, reads and deletion", async () => {
  const config = { ...configured, privateBucket: "app", publicBase: "https://cdn.example.com" };
  const privateKey = "private/uploads/u1/attachment.png";
  const publicKey = "uploads/u1/avatar.png";
  const sign: PresignSigner = async (_client, command) => (command as PutObjectCommand | GetObjectCommand).input.Bucket!;

  for (const [key, bucket] of [[privateKey, "app"], [publicKey, "assets"]] as const) {
    assert.equal(await createPresignedUploadUrl({ config, key, contentType: "image/png", size: 10, sign }), bucket);
    assert.equal(await createPresignedDownloadUrl({ config, key, sign }), bucket);
    await deleteObject({ config, key, send: async (_client, command) => assert.equal(command.input.Bucket, bucket) });
  }
  assert.equal(buildPublicUrl(config, privateKey), `http://localhost:9000/app/${privateKey}`);
  assert.equal(buildPublicUrl(config, publicKey), `https://cdn.example.com/${publicKey}`);
});

test("sticker purpose is image-only with a 2 MiB cap", async () => {
  const deps = {
    config: configured,
    rateLimiter: createRateLimiter({ limit: 100 }),
    sign: (async () => "https://signed.example/put") as PresignSigner,
  };
  const sticker = await createImageUpload(
    { userId: "u1", contentType: "image/webp", size: 1024, purpose: "sticker" },
    deps,
  );
  assert.match(sticker.key, /\.webp$/);
  await assert.rejects(
    createImageUpload(
      { userId: "u1", contentType: "image/webp", size: 2 * 1024 * 1024 + 1, purpose: "sticker" },
      deps,
    ),
    (error: unknown) => error instanceof UploadError && error.code === "TOO_LARGE",
  );
});

test("listS3BucketUsage pages, caches for the TTL and does not cache failures", async () => {
  resetS3BucketUsageCacheForTests();
  let calls = 0;
  const listPage = async (token: string | undefined) => {
    calls++;
    return token === undefined
      ? { Contents: [{ Size: 10 }, { Size: 5 }], IsTruncated: true, NextContinuationToken: "p2" }
      : { Contents: [{ Size: 7 }], IsTruncated: false };
  };
  const usage = await listS3BucketUsage(configured, { now: 1_000, listPage });
  assert.deepEqual(usage, { objects: 3, bytes: 22, truncated: false });
  assert.equal(calls, 2);
  // Within the TTL: served from cache, no new listing.
  assert.deepEqual(await listS3BucketUsage(configured, { now: 30_000, listPage }), usage);
  assert.equal(calls, 2);
  // After the TTL: lists again. (Cache timestamp is real Date.now() on
  // store, so jump far past it.)
  await listS3BucketUsage(configured, { now: Date.now() + 61_000, listPage });
  assert.equal(calls, 4);

  resetS3BucketUsageCacheForTests();
  let failures = 0;
  const flaky = async () => {
    failures++;
    if (failures === 1) throw new Error("s3 down");
    return { Contents: [{ Size: 1 }], IsTruncated: false };
  };
  await assert.rejects(listS3BucketUsage(configured, { listPage: flaky }), /s3 down/);
  // Failure was not cached: the next call retries and succeeds.
  assert.deepEqual(await listS3BucketUsage(configured, { listPage: flaky }), {
    objects: 1,
    bytes: 1,
    truncated: false,
  });
  resetS3BucketUsageCacheForTests();
});

test("known media hashes block every purpose, require an exact digest, and bind it to a signed header", async () => {
  const deps = { config: configured, rateLimiter: createRateLimiter(), blockedHashes: "A".repeat(64) };
  const file = { userId: "user", purpose: "post", contentType: "image/png", size: 10 } as const;
  await assert.rejects(createImageUpload(file, deps), { code: "CHECKSUM_REQUIRED" });
  await assert.rejects(createImageUpload({ ...file, sha256: "b".repeat(64) }, { ...deps, blockedHashes: "misconfigured" }), { code: "POLICY_UNAVAILABLE" });
  for (const purpose of ["post", "avatar", "banner", "story", "chat", "sticker"] as const) {
    await assert.rejects(createImageUpload({ ...file, purpose, sha256: "a".repeat(64) }, deps), { code: "CONTENT_POLICY" });
  }
  const allowed = await createImageUpload({ ...file, sha256: "b".repeat(64) }, deps);
  const url = new URL(allowed.uploadUrl);
  assert.match(url.searchParams.get("X-Amz-SignedHeaders") ?? "", /x-amz-checksum-sha256/);
  assert.equal(url.searchParams.has("x-amz-checksum-sha256"), false);
});

test("private uploads are private/no-store and return no public URL", async () => {
  let captured: { command: unknown } | null = null;
  const sign: PresignSigner = async (_client, command) => {
    captured = { command };
    return "https://signed.example/upload";
  };
  const result = await createImageUpload(
    { userId: "u1", contentType: "audio/webm", size: 99, purpose: "chat" },
    { config: configured, rateLimiter: createRateLimiter(), sign },
  );
  assert.match(result.key, /^private\/uploads\/u1\//);
  assert.equal(result.publicUrl, "");
  assert.equal(result.cacheControl, "private, no-store");
  const { command } = captured as unknown as { command: PutObjectCommand };
  assert.equal(command.input.CacheControl, "private, no-store");
});

test("presigned GET of a private file pins no-store and attachment", async () => {
  let captured: { command: unknown } | null = null;
  const sign: PresignSigner = async (_client, command) => {
    captured = { command };
    return "https://signed.example/download";
  };
  await createPresignedDownloadUrl({
    config: configured,
    key: "private/uploads/u1/secret.pdf",
    sign,
  });
  const { command } = captured as unknown as { command: GetObjectCommand };
  assert.equal(command.input.ResponseCacheControl, "private, no-store");
  assert.equal(command.input.ResponseContentDisposition, "attachment");

  // Inline media stays inline, but still never publicly cacheable.
  await createPresignedDownloadUrl({
    config: configured,
    key: "private/uploads/u1/photo.png",
    sign,
  });
  const second = captured as unknown as { command: GetObjectCommand };
  assert.equal(second.command.input.ResponseCacheControl, "private, no-store");
  assert.equal(second.command.input.ResponseContentDisposition, undefined);
});
