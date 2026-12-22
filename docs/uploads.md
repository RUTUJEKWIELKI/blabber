# Image uploads

## Reply images (optional, independent of S3)

Apply migration `20261218030000_private_reply_media` before setting
`REPLY_MEDIA_SECRET` on any server replica. Generate a dedicated random
32-byte secret encoded as standard Base64 in a secret manager. Keep the
same secret on every replica and back it up separately from the database.
Missing or malformed keys disable the feature, not text replies. Replacing
a key makes earlier photos unreadable unless their envelopes are re-encrypted
using the old key. This version does not implement automatic rotation.
Keep request and response body capture off in your reverse proxy and APM.

The authenticated reply mutation receives one still PNG, JPEG or WebP
(maximum 512 KiB before Base64, 8 MP decoded), a caption in the reply and
1–300 characters of alt text. It checks signatures, decodes and strips
metadata with Sharp, and stores a WebP (at most 1280 px on its longest
side and 256 KiB) and alt text in one AES-256-GCM envelope. Version 1 binds
the reply ID, author and parent. This is **server-side protection, not
end-to-end encryption**. No public object, pre-signed URL or separate
upload token is created.

The envelope commits with the post and audience. Every explicit reveal
requires a new authenticated, non-cacheable request and a current read
decision on both reply and parent. Audience expansion can grant future
access; narrowing cannot recall previously delivered copies. Soft deletion
prevents retrieval; hard deletion cascades to the envelope. Database backups
remain subject to the operator's retention policy.

Budget for database, WAL and backup growth: 1,000 full-size images consume
about 250 MiB before overhead. The shared limiter permits 12 write attempts
per hour and 60 reads per minute per account; without Redis those budgets
are per instance. Measure growth and cold-start decoding before a broad
rollout. In staging, verify Sharp's native binary is present, upload from
one account, reveal from a second and revoke its access. Never test with
real private photos.

## Public image upload (S3, presigned PUT)

Public images (top-level posts, avatar, profile banner) go directly from the browser
to an S3 or compatible bucket (MinIO, Cloudflare R2, Supabase Storage).
This public upload path does not accept file bytes; it issues a short-lived, signed
URL for writing. Implementation: `packages/api/src/lib/s3.ts` +
`packages/api/src/routers/upload.ts`.

Upload is **optional**: without S3 configuration the app works normally,
and the upload procedure returns the error `Image uploads are not configured`
(`PRECONDITION_FAILED`).

Post composers use `publicPost` only after a public audience is selected.
The server checks account privacy before signing and again before publication.
The legacy `post` image preset used elsewhere does not restrict storage access.
Uploaded files are public by link immediately, even before a scheduled post
is published. Restricting a post later cannot revoke its existing image URLs.

## Flow

1. The client (logged in) calls the tRPC `upload.createPresignedUpload`:
   ```ts
   { contentType: "image/png", size: 123456, purpose: "publicPost" | "avatar" | "banner" }
   ```
2. The server validates the type and size, checks the request limit, generates the key
   `uploads/<userId>/<uuid>.<ext>`, and returns:
   ```ts
   { uploadUrl, publicUrl, key, expiresIn: 300, cacheControl }
   ```
3. The client does a `PUT uploadUrl` with the file bytes within 300 s. **It must send
   exactly these headers** (they are part of the signature; a different header = `403`):
   - `Content-Type: <the same type as in step 1>`
   - `Cache-Control: <cacheControl from step 2>` (`public, max-age=31536000,
     immutable` for public purposes, `private, no-store` for `chat`)
   - `Content-Length` is set by the browser — it must equal the `size` from step 1
     (the signature enforces the exact size, so a larger file than
     declared cannot be uploaded).
4. After a successful PUT, the client saves `publicUrl` where the image is to
   appear: the post's `imageUrl`, `image` (avatar), or the profile's `bannerUrl`
   (`user.updateProfile`, `null` removes the banner). For `purpose: "chat"`
   `publicUrl` is empty by design — store only `key` and let reads resolve to
   a presigned GET.

Procedure errors (the messages are a contract with the UI, which maps them to i18n):

| tRPC code | Message | When |
| --- | --- | --- |
| `PRECONDITION_FAILED` | `Image uploads are not configured` | no S3 configuration |
| `BAD_REQUEST` | `composer.publicImagesOnly` | private or unavailable account for a composer image |
| `BAD_REQUEST` | `Unsupported image type` | type outside the allowlist |
| `PAYLOAD_TOO_LARGE` | `Image is too large` | size over the limit |
| `TOO_MANY_REQUESTS` | `Too many uploads, try again later` | over 30 presigns / 10 min per user |

Allowed types: `image/jpeg`, `image/png`, `image/webp`, `image/gif`,
`image/avif`. SVG is deliberately disallowed (an XSS vector with public
reads from the same domain as the bucket/CDN).

## Configuration (env)

The variables are read by `@blabber/api` directly from `process.env` (not via
the generated varlock `ENV`), declared as `@optional`
in `apps/server/.env.schema`. The server also loads a plain `.env` via
`dotenv/config` (it does not overwrite existing values; varlock validation
works as before).

| Variable | Default | Description |
| --- | --- | --- |
| `S3_BUCKET` | `assets` | bucket name |
| `S3_ENDPOINT` | — | endpoint for S3-compatible storage (MinIO/R2/Supabase); none = AWS S3 |
| `S3_REGION` | — | region; takes precedence over `AWS_REGION` |
| `AWS_REGION` | — | region (fallback) |
| `AWS_ACCESS_KEY_ID` | — | access key; without it the default SDK chain works (e.g. an IAM role) |
| `AWS_SECRET_ACCESS_KEY` | — | secret |
| `S3_PUBLIC_URL` | — | public read base URL (CDN / the provider's public URL); `publicUrl = <base>/<key>` |
| `S3_UPLOAD_MAX_MB` | `8` | maximum image size in MiB |
| `S3_UPLOADS_ENABLED` | — | `true` explicitly enables uploads without keys in the env (plain AWS + IAM role) |

Uploads are considered configured when **both** keys are set
(`AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`), **or** `S3_ENDPOINT`,
**or** `S3_UPLOADS_ENABLED=true`. The region alone is not enough.

The S3 client is created lazily (`forcePathStyle: true`), so addressing
is path-style: `<endpoint>/<bucket>/<key>`. When there is an endpoint but no
region, `us-east-1` is used for signing (MinIO accepts any
region; for R2 set `S3_REGION=auto`).

`publicUrl` is built in this order: `S3_PUBLIC_URL` → path-style on the
endpoint → AWS `https://<bucket>.s3.<region>.amazonaws.com/<key>`
(region `us-east-1` by default — on AWS set the bucket's real region,
otherwise the read URL will be wrong).

### Examples

AWS S3 (keys in the env):

```bash
S3_BUCKET=assets
S3_REGION=eu-central-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
# optionally a CDN in front of the bucket:
# S3_PUBLIC_URL=https://cdn.example.com
```

AWS S3 with an IAM role (no keys):

```bash
S3_BUCKET=assets
S3_REGION=eu-central-1
S3_UPLOADS_ENABLED=true
```

MinIO (local / self-hosted):

```bash
S3_BUCKET=assets
S3_ENDPOINT=http://localhost:9000
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
```

Cloudflare R2:

```bash
S3_BUCKET=assets
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
# public reads via an R2 domain / custom domain:
S3_PUBLIC_URL=https://images.example.com
```

Supabase Storage (S3 protocol):

```bash
S3_BUCKET=assets
S3_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
S3_REGION=<project region>
AWS_ACCESS_KEY_ID=...        # S3 access key from the Storage settings
AWS_SECRET_ACCESS_KEY=...
S3_PUBLIC_URL=https://<project-ref>.supabase.co/storage/v1/object/public/assets
```

## Bucket: CORS and public reads

The browser PUTs directly to the bucket, so the bucket must allow
CORS from the app origin. Example CORS configuration (AWS S3 / MinIO;
replace the origin with the production one, do not use `*` with credentials — here
there are no credentials, the signature is in the URL, but restrict the origin anyway):

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type", "cache-control"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Reads are public via `publicUrl`, so the bucket (or the `uploads/`
prefix) must allow public `GET`, or reads go
through the CDN set in `S3_PUBLIC_URL`. Example AWS policy restricted
to the uploads prefix:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::assets/uploads/*"
    }
  ]
}
```

On R2, public reads are enabled separately (r2.dev / custom domain), and then
`S3_PUBLIC_URL` is required. In MinIO: `mc anonymous set download
local/assets` or a policy on the prefix. In Supabase the bucket must be public.

For a future private bucket there is the
`createPresignedDownloadUrl` helper (GET, 3600 s) in `lib/s3.ts` — deliberately not
exposed via tRPC.

## Limits and security

- Size: 8 MiB by default (`S3_UPLOAD_MAX_MB`), enforced by the signature
  (`ContentLength` is signed) — the bucket will reject a different size.
- Type: an allowlist of 5 raster types, `Content-Type` is also signed,
  so the object lands with the declared type. File content is not
  verified (no sniffing/antivirus) — public reads from a separate
  domain/CDN limit the effects of any abuse.
- Key: `uploads/<userId>/<uuid>.<ext>`, userId sanitized to
  `[A-Za-z0-9_-]` (no `../`), the uuid makes keys unguessable and
  immutable (hence the year-long `immutable` cache).
- The upload URL lives 300 s and works only for a logged-in user
  (`protectedProcedure`); rate limit 30 presigns / 10 min / user.
  The limiter is **in-memory and per server instance** — with several
  instances the effective limit multiplies, and a restart resets it.
- A presign does not create an object. An upload that landed but was
  never attached (abandoned draft) can be cleaned up with
  `upload.deleteUpload { key }`: ownership is proven by the
  `uploads/<userId>/...` key, foreign keys answer `NOT_FOUND`, and the
  worker's reference-checked `s3-delete` job keeps any object still
  used by content. The story editor queues this automatically when
  draft media is replaced, removed, or finishes uploading after the
  editor closed.
- S3 keys should have permissions only for this bucket
  (`s3:PutObject` on `uploads/*`; `GetObject` only if the bucket is private).

## Blocking known file hashes

By default, the API receives no file bytes or fingerprint. To reject known
files, set the server-only environment variable
`MODERATION_BLOCKED_SHA256` to a comma- or whitespace-separated list of
64-character SHA-256 hex digests from a trusted source. Restart each API
instance. A malformed list prevents signing rather than disabling the check.
Do not publish this list or add it to application logs.

This requires HTTPS (or localhost), a bucket that enforces SHA-256 PUT
checksums, and CORS allowing the `x-amz-checksum-sha256` request header.
Deploy the updated client first. Test in staging using a **harmless**
fixture: block its digest, confirm no upload URL is issued, and verify
that storage rejects a PUT whose bytes differ from the signed checksum.
A provider that ignores checksums is not suitable for this mode.

When the policy is enabled the first presign request asks the client for a
checksum. The shared web uploader hashes the final bytes after any image
compression and resubmits exactly once. A permitted digest is signed as a
required, base64-encoded PUT header. This applies to posts, profile images,
banners, stories, chat files, voice notes and stickers. The server does
not save digests for uploads. Exact matching cannot classify new imagery,
re-encoded files, links or existing bucket objects. See
[moderation](admin.md#explicit-content-review) for review and removal.

## Database

Profile banner as an image: the `User.bannerUrl` column (nullable, next to the
existing `bannerStyle`), migration
`20261214160000_banner_url` (`ALTER TABLE "user" ADD COLUMN "bannerUrl" TEXT`).
Like the other migrations: apply before deploy (`db:generate` +
migration/`db:push`).

## Tests

Pure helpers and the presign flow (fake signer + real offline signing,
with no contact with S3):

```bash
cd packages/api
../../apps/server/node_modules/.bin/tsx --test src/lib/s3.test.ts
```
