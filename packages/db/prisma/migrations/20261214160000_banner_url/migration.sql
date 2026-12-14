-- Profile banner image URL (uploaded via presigned S3 PUT, see docs/uploads.md).
-- Additive and nullable: existing rows keep bannerStyle-only banners.
ALTER TABLE "user" ADD COLUMN "bannerUrl" TEXT;
