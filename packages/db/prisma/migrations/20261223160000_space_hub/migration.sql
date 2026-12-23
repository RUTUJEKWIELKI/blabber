-- Additive: old Spaces keep their owner, conversations and all existing chat ACLs.
ALTER TABLE "space" ADD COLUMN "announcement" TEXT CHECK (char_length("announcement") <= 500);

CREATE TABLE "space_membership" (
  "spaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','active','closed')),
  "role" TEXT NOT NULL DEFAULT 'member' CHECK ("role" IN ('member','moderator')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("spaceId","userId"),
  CHECK ("status"='active' OR "role"='member')
);
CREATE INDEX "space_membership_userId_status_expiresAt_idx" ON "space_membership"("userId","status","expiresAt");

CREATE TABLE "space_artwork" (
  "spaceId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('avatar','banner')),
  "bytes" BYTEA NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 262144),
  "thumbnail" BYTEA CHECK ("thumbnail" IS NULL OR ("kind"='avatar' AND octet_length("thumbnail") BETWEEN 1 AND 16384)),
  PRIMARY KEY ("spaceId","kind")
);

ALTER TABLE "space_membership" ADD CONSTRAINT "space_membership_spaceId_fkey"
  FOREIGN KEY ("spaceId") REFERENCES "space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "space_membership" ADD CONSTRAINT "space_membership_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "space_artwork" ADD CONSTRAINT "space_artwork_spaceId_fkey"
  FOREIGN KEY ("spaceId") REFERENCES "space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "space_createdAt_id_idx" ON "space"("createdAt", "id");
